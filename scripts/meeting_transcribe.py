"""녹음 wav를 받아쓰기 JSON 한 줄로 내보낸다. 모델은 프로세스 동안 유지한다."""

import json
import sys
import wave

import numpy as np
from faster_whisper import WhisperModel


def read_wav(wav_path):
    with wave.open(wav_path, 'rb') as wav_file:
        channel_count = wav_file.getnchannels()
        sample_width = wav_file.getsampwidth()
        frame_count = wav_file.getnframes()
        frames = wav_file.readframes(frame_count)
    if sample_width != 2:
        raise RuntimeError('16비트 음성만 변환할 수 있습니다.')
    samples = np.frombuffer(frames, dtype=np.int16).astype(np.float32) / 32768.0
    if channel_count > 1:
        samples = samples.reshape(-1, channel_count).mean(axis=1)
    return np.ascontiguousarray(samples)


def write_message(payload):
    sys.stdout.write(json.dumps(payload, ensure_ascii=False) + '\n')
    sys.stdout.flush()


def main():
    model_name = sys.argv[1] if len(sys.argv) > 1 and sys.argv[1].strip() else 'small'
    try:
        model = WhisperModel(model_name, device='cpu', compute_type='int8')
    except Exception as error:
        write_message({'error': f'받아쓰기 모델을 열지 못했습니다. {error}'})
        return 1

    write_message({'ready': True})

    for raw_line in sys.stdin:
        wav_path = raw_line.strip()
        if not wav_path:
            continue
        try:
            samples = read_wav(wav_path)
            segments, _info = model.transcribe(
                samples,
                language='ko',
                vad_filter=True,
                beam_size=5,
            )
            items = []
            for segment in segments:
                text = (segment.text or '').strip()
                if not text:
                    continue
                items.append({
                    'start': round(float(segment.start), 2),
                    'end': round(float(segment.end), 2),
                    'text': text,
                })
            write_message({'segments': items})
        except Exception as error:
            write_message({'error': f'받아쓰기에 실패했습니다. {error}'})
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
