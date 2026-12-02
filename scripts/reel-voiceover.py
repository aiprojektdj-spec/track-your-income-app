"""Voiceover fuer Stackr-Reels lokal erzeugen (Chatterbox Multilingual, Stimmklon).

Aufruf:
  ~/.venvs/chatterbox/Scripts/python.exe scripts/reel-voiceover.py <referenz.wav> <skript-nr> [ausgabe-ordner]
  (eigene venv: chatterbox braucht numpy < 2 und setuptools < 81)

Liest den Sprechertext aus docs/reels-konzept-2026-11-29/02-konzept-und-skripte.md
(Zeilen "- [Sek] Text -> *Bild*" unter "### <nr> -"), spricht jede Zeile einzeln ein
und schreibt voiceover.wav plus zeiten.json (Start/Ende je Zeile) fuer Antigravity.
"""
import json, re, sys
from pathlib import Path

import torch
import torchaudio
from chatterbox.mtl_tts import ChatterboxMultilingualTTS

PAUSE_S = 0.25
DOC = Path(__file__).resolve().parent.parent / "docs/reels-konzept-2026-11-29/02-konzept-und-skripte.md"


def zeilen(nr: str):
    text = DOC.read_text(encoding="utf-8")
    m = re.search(rf"^### {nr} .*?(?=^### |^## )", text, re.S | re.M)
    if not m:
        sys.exit(f"Skript {nr} nicht gefunden")
    return [z.strip() for z in re.findall(r"^- \[\d+\] (.+?) →", m.group(0), re.M)]


def main():
    ref, nr = sys.argv[1], sys.argv[2].zfill(2)
    out = Path(sys.argv[3] if len(sys.argv) > 3 else f"output/reels/{nr}")
    out.mkdir(parents=True, exist_ok=True)
    model = ChatterboxMultilingualTTS.from_pretrained(device="cuda" if torch.cuda.is_available() else "cpu")
    stille = torch.zeros(1, int(model.sr * PAUSE_S))
    teile, zeiten, t = [], [], 0.0
    for satz in zeilen(nr):
        # ruhig und trocken: wenig Uebertreibung, langsameres Tempo
        wav = model.generate(satz, language_id="de", audio_prompt_path=ref,
                             exaggeration=0.3, cfg_weight=0.4)
        dauer = wav.shape[1] / model.sr
        zeiten.append({"text": satz, "start": round(t, 2), "ende": round(t + dauer, 2)})
        teile += [wav, stille]
        t += dauer + PAUSE_S
        print(f"{t:6.1f}s  {satz}")
    torchaudio.save(str(out / "voiceover.wav"), torch.cat(teile, dim=1), model.sr)
    (out / "zeiten.json").write_text(json.dumps(zeiten, ensure_ascii=False, indent=2), encoding="utf-8")
    print("fertig:", out)


if __name__ == "__main__":
    main()
