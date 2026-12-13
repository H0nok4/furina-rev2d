"""
Japanese readings for the lip-sync timeline (server/ja.mjs).

Runs with GPT-SoVITS's own Python (it ships pyopenjtalk, the same front end its Japanese g2p
uses), so the mouth follows the reading the TTS actually speaks.

  stdin   JSON list of strings
  stdout  JSON list, per string a list of [surface, reading in katakana] words
          (punctuation comes back with reading "、")

  --check  print the words of each line as text instead (to proof-read the readings)
"""
import json
import sys

import pyopenjtalk


def words(text):
    out = []
    for f in pyopenjtalk.run_frontend(text):
        out.append([f["string"], f["pron"].replace("’", "")])
    return out


def main():
    texts = json.loads(sys.stdin.buffer.read().decode("utf-8"))
    result = [words(t) for t in texts]
    if "--check" in sys.argv:
        lines = []
        for t, ws in zip(texts, result):
            lines.append(t)
            lines.append("   " + " ".join(f"{s}({p})" if s != p else s for s, p in ws if p != "、" or s == "、"))
        sys.stdout.buffer.write(("\n".join(lines) + "\n").encode("utf-8"))
    else:
        sys.stdout.buffer.write(json.dumps(result, ensure_ascii=False).encode("utf-8"))


if __name__ == "__main__":
    main()
