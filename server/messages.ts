import { MOST_BOXES, type FlatStroke, type ToServer } from '../shared/protocol.ts';

const MOST_STROKES = 100;

const isText = (value: unknown): value is string => typeof value === 'string' && value.length <= 500;
const isNumber = (value: unknown): value is number => Number.isFinite(value);

function isBoxes(value: unknown, fewest = 1): value is FlatStroke[][] {
  const isStroke = (stroke: unknown) =>
    Array.isArray(stroke) && stroke.length >= 2 && stroke.length % 2 === 0 && stroke.every(isNumber);
  const isBox = (box: unknown) =>
    Array.isArray(box) && box.length > 0 && box.length <= MOST_STROKES && box.every(isStroke);
  return Array.isArray(value) && value.length >= fewest && value.length <= MOST_BOXES && value.every(isBox);
}

/** Read a message from a player's browser. Returns null for anything malformed. */
export function readMessage(text: string): ToServer | null {
  let m: Record<string, unknown>;
  try {
    m = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof m !== 'object' || m === null) return null;
  switch (m.type) {
    case 'join':
      return isText(m.code) && isText(m.instanceId) ? { type: 'join', code: m.code, instanceId: m.instanceId } : null;
    case 'guest':
      return isText(m.name) ? { type: 'guest', name: m.name } : null;
    case 'resume':
      return isText(m.session) ? { type: 'resume', session: m.session } : null;
    case 'start':
    case 'end':
      return { type: m.type };
    case 'submit':
      return isNumber(m.number) && isBoxes(m.boxes) ? { type: 'submit', number: m.number, boxes: m.boxes } : null;
    case 'last':
      return isNumber(m.number) && isBoxes(m.boxes, 0) ? { type: 'last', number: m.number, boxes: m.boxes } : null;
    case 'hint':
    case 'give up':
    case 'ready':
    case 'appeal':
      return isNumber(m.number) ? { type: m.type, number: m.number } : null;
    case 'agree':
      return isNumber(m.number) && isText(m.player) ? { type: 'agree', number: m.number, player: m.player } : null;
    default:
      return null;
  }
}
