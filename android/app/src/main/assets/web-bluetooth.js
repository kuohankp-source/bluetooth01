// Android WebView has no Web Bluetooth. This gives the page the part of navigator.bluetooth it uses,
// backed by the app's own Bluetooth code (PrinterBridge.java). Runs before the page's scripts.
(() => {
  const native = window.P15Native;
  if (!native || window.top !== window) return;

  let nextId = 1;
  const waiting = new Map();
  const devices = new Map(); // address -> Device

  native.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.event) {
      const device = devices.get(m.address);
      if (!device) return;
      if (m.event === 'disconnected') device._lost();
      if (m.event === 'value') device._value(m.key, m.value);
      return;
    }
    const call = waiting.get(m.id);
    if (!call) return;
    waiting.delete(m.id);
    if (m.error) call.reject(new DOMException(m.error, m.name || 'NetworkError'));
    else call.resolve(m.result);
  };

  function send(op, args = {}) {
    return new Promise((resolve, reject) => {
      const id = nextId++;
      waiting.set(id, { resolve, reject });
      native.postMessage(JSON.stringify({ id, op, ...args }));
    });
  }

  function toBase64(source) {
    const bytes = ArrayBuffer.isView(source)
      ? new Uint8Array(source.buffer, source.byteOffset, source.byteLength) : new Uint8Array(source);
    let s = '';
    bytes.forEach(b => { s += String.fromCharCode(b); });
    return btoa(s);
  }
  const fromBase64 = s => new DataView(Uint8Array.from(atob(s), c => c.charCodeAt(0)).buffer);

  class Characteristic extends EventTarget {
    constructor(service, info) {
      super();
      this.service = service;
      this.uuid = info.uuid;
      this.properties = info.properties;
      this.value = null;
      this._key = info.key; // tells characteristics with the same UUID apart
    }
    _call(op, args) {
      return send(op, { address: this.service.device.id, key: this._key, ...args });
    }
    async startNotifications() {
      this.service.device._characteristics.set(this._key, this);
      await this._call('notify');
      return this;
    }
    writeValueWithoutResponse(value) {
      return this._call('write', { value: toBase64(value), response: false });
    }
    writeValueWithResponse(value) {
      return this._call('write', { value: toBase64(value), response: true });
    }
    writeValue(value) {
      return this._call('write', { value: toBase64(value), response: this.properties.write });
    }
  }

  class Service {
    constructor(device, uuid, characteristics) {
      this.device = device;
      this.uuid = uuid;
      this._list = characteristics.map(c => new Characteristic(this, c));
    }
    async getCharacteristic(uuid) {
      const found = this._list.find(c => c.uuid === String(uuid).toLowerCase());
      if (!found) throw new DOMException('找不到印表機的藍牙功能', 'NotFoundError');
      return found;
    }
  }

  class Device extends EventTarget {
    constructor({ address, name }) {
      super();
      this.id = address;
      this.name = name;
      this._characteristics = new Map();
      const device = this;
      this.gatt = {
        device,
        connected: false,
        async connect() {
          device._characteristics.clear();
          await send('connect', { address });
          this.connected = true;
          return this;
        },
        disconnect() {
          if (!this.connected) return;
          send('disconnect', { address }).catch(() => {});
          device._lost();
        },
        async getPrimaryService(uuid) {
          const s = await send('service', { address, uuid: String(uuid).toLowerCase() });
          return new Service(device, s.uuid, s.characteristics);
        }
      };
    }
    _lost() {
      if (!this.gatt.connected) return;
      this.gatt.connected = false;
      this.dispatchEvent(new Event('gattserverdisconnected'));
    }
    _value(key, value) {
      const c = this._characteristics.get(key);
      if (!c) return;
      c.value = fromBase64(value);
      c.dispatchEvent(new Event('characteristicvaluechanged'));
    }
  }

  const bluetooth = {
    getAvailability: () => send('available'),
    async requestDevice(options = {}) {
      const prefixes = (options.filters || []).map(f => f.namePrefix || f.name).filter(Boolean);
      const info = await send('choose', { prefixes });
      let device = devices.get(info.address);
      if (!device) devices.set(info.address, device = new Device(info));
      return device;
    }
  };
  Object.defineProperty(navigator, 'bluetooth', { value: bluetooth, configurable: true });
})();
