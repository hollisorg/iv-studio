"""Word boundaries for one short H3 take using Studio's installed, offline Whisper."""
import json
import re
import sys
import torch
import numpy as np
from transformers import WhisperForConditionalGeneration, WhisperProcessor


def leading_pause(samples, chunks):
    # On mixed speech Whisper can spread a few short words across an
    # unrelated opening. Retry only after a substantial gap inside a
    # suspiciously long leading alignment, never a fixed-length crop.
    if len(chunks) < 2:
        return 0
    bounds = [c["timestamp"] for c in chunks[:2]]
    if any(t is None for pair in bounds for t in pair):
        return 0
    wide = [b for a, b in bounds if b - a > 1.2]
    if not wide:
        return 0
    count = len(samples) // 320
    levels = np.sqrt(np.mean(samples[:count*320].reshape(count, 320) ** 2, axis=1))
    if count < 50 or not np.isfinite(levels).all():
        return 0
    gate = np.percentile(levels, 95) * .08
    quiet = 0
    offset = 0
    for i, level in enumerate(levels):
        if level < gate:
            quiet += 1
            continue
        if quiet >= 8 and 20 <= i <= max(wide)*50 and count-i >= 25:
            offset = (i - 5) * 320
        quiet = 0
    return offset


def words(model_dir, pcm):
    torch.set_num_threads(min(6, torch.get_num_threads()))
    samples = np.fromfile(pcm, dtype="<f4")
    if not 0 < len(samples) <= 16 * 16000:
        raise ValueError("Expected a short take")
    processor = WhisperProcessor.from_pretrained(model_dir, local_files_only=True)
    model = WhisperForConditionalGeneration.from_pretrained(
        model_dir, local_files_only=True, dtype=torch.float32, attn_implementation="eager"
    ).eval()

    def recognize(audio):
        batch = processor(audio, sampling_rate=16000, return_tensors="pt", return_attention_mask=True)
        with torch.inference_mode():
            # Only the decoder needs attention maps for word alignment. Keeping the
            # encoder's maps for all 30 seconds of padding costs several extra GiB.
            encoded = model.model.encoder(batch.input_features, output_attentions=False)
            out = model.generate(
                encoder_outputs=encoded, attention_mask=batch.attention_mask,
                language="en", task="transcribe", max_new_tokens=96,
                return_timestamps=True, return_token_timestamps=True, return_dict_in_generate=True
            )
        _, result = processor.tokenizer._decode_asr(
            [{"tokens": out["sequences"], "token_timestamps": out["token_timestamps"]}],
            return_timestamps="word", return_language=False, time_precision=0.02
        )
        return result["chunks"]

    first = recognize(samples)
    pos = leading_pause(samples, first)
    if not pos:
        return first
    # Only move the boundaries if the shorter recording independently
    # produces the same words. Leave uncertain timestamps for manual review.
    second = recognize(samples[pos:])
    def normalized(chunks):
        return re.findall(r"[a-z0-9]+", " ".join(c["text"] for c in chunks).lower())
    if normalized(first) != normalized(second):
        return []
    for c in second:
        start, stop = c["timestamp"]
        if start is None or stop is None:
            return []
        c["timestamp"] = [start + pos/16000, stop + pos/16000]
    return second


if __name__ == "__main__":
    print(json.dumps(words(sys.argv[1], sys.argv[2])))
