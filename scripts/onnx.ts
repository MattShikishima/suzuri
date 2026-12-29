/** A field of a protobuf message that holds text or another message. */
function field(number: number, content: Buffer): Buffer {
  if (number > 15 || content.length > 127) throw new Error('Needs a longer encoding');
  return Buffer.concat([Buffer.from([(number << 3) | 2, content.length]), content]);
}

/**
 * Add a step in the middle of an ONNX model to its outputs. Joining two protobuf
 * messages merges them, so this only has to append the few fields that are new.
 */
export function exposeOutput(model: Buffer, name: string): Buffer {
  // ValueInfoProto: 1 is the name, 2 the type. In it, 1 is a tensor with elements of type 1, float.
  const type = field(1, Buffer.from([1 << 3, 1]));
  const output = Buffer.concat([field(1, Buffer.from(name)), field(2, type)]);
  // ModelProto 7 is the graph, and GraphProto 12 an output.
  return Buffer.concat([model, field(7, field(12, output))]);
}
