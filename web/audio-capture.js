/** @returns {Promise<() => void>} Disconnects capture and releases its audio nodes. */
export async function capturePcmInput(context, stream, onSamples) {
  let node;
  if (context.audioWorklet) {
    try {
      await context.audioWorklet.addModule("/pcm-worklet.js");
      node = new AudioWorkletNode(context, "nida-capture", {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [1],
      });
      node.port.onmessage = (event) => onSamples(event.data);
    } catch {
      if (context.state === "closed")
        throw new Error("The audio session ended.");
    }
  }
  if (!node) {
    node = context.createScriptProcessor(1024, 1, 1);
    node.onaudioprocess = (event) =>
      onSamples(event.inputBuffer.getChannelData(0));
  }
  const input = context.createMediaStreamSource(stream);
  const mute = context.createGain();
  mute.gain.value = 0;
  input.connect(node);
  node.connect(mute);
  mute.connect(context.destination);
  return () => {
    if (node.port) {
      node.port.onmessage = null;
      node.port.close();
    } else node.onaudioprocess = null;
    input.disconnect();
    node.disconnect();
    mute.disconnect();
  };
}
