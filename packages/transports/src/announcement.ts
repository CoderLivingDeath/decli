import { CodecNotAnnouncedError, type CodecName } from "@decli/codecs";
import { announcesCodec, parseStreamHello, type StreamEvent } from "@decli/protocol";

/**
 * Проверяет capability на первом событии потока. Сам конверт применяет
 * ассемблер; здесь важно не пропустить ни одного события до отказа.
 */
export function assertCodecAnnounced(value: unknown, codec: CodecName): void {
  if (codec === "jsonl") {
    return;
  }

  if (typeof value !== "object" || value === null) {
    return;
  }

  const hello = parseStreamHello(value as StreamEvent);

  if (hello !== undefined && !announcesCodec(hello.payload.capabilities, codec)) {
    throw new CodecNotAnnouncedError(codec);
  }
}
