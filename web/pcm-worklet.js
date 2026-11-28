class NidaCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buffer = new Float32Array(512);
    this.used = 0;
  }
  process(inputs) {
    const channel = inputs[0]?.[0];
    if (!channel) return true;
    const space = this.buffer.length - this.used;
    const count = Math.min(space, channel.length);
    this.buffer.set(channel.subarray(0, count), this.used);
    this.used += count;
    if (this.used === this.buffer.length) {
      this.port.postMessage(this.buffer, [this.buffer.buffer]);
      this.buffer = new Float32Array(512);
      this.used = channel.length - count;
      this.buffer.set(channel.subarray(count));
    }
    return true;
  }
}
registerProcessor("nida-capture", NidaCapture);
