"""Original miniature 'Salut de velours' for the 24-second release trailer.

Run with Python 3, NumPy and SciPy. No samples, MIDI assets or network calls.
The score uses quarter-note beats, counted from zero in each 4/4 bar.
"""
from pathlib import Path
import wave

import numpy as np
from scipy import ndimage, signal

RATE = 48000
BEAT = 60 / 120
N = round(12 * 4 * BEAT * RATE)
OUTPUT = Path(__file__).resolve().parents[2] / 'promo_v14/work/music.wav'
RNG = np.random.default_rng(41372)
STEREO = np.zeros((N, 2))
TAU = 2 * np.pi


def pitch(name):
    return 12 * (int(name[-1]) + 1) + 'C D EF G A B'.index(name[0]) + name.count('#') - name.count('b')


def filt(x, cutoff, kind='lowpass', order=2):
    return signal.sosfilt(signal.butter(order, cutoff, kind, fs=RATE, output='sos'), x, axis=0)


def place(start, sound, gain, pan):
    i = max(0, round(start * RATE))
    n = min(N - i, len(sound))
    theta = np.pi * (1 + np.clip(pan, -.92, .92)) / 4
    STEREO[i:i + n] += (gain * sound[:n, None]) * np.array([np.cos(theta), np.sin(theta)])


def tone(at, name, length, level, instrument='keys', pan=0):
    """Damped partials with a separate attack, string stretch and key release."""
    midi = pitch(name)
    frequency = 440 * 2 ** ((midi - 69 + RNG.normal(0, .013)) / 12)
    hold = length * BEAT
    attack, release = {
        'bass': (.003, .095), 'pluck': (.002, .062), 'keys': (.003, .094),
        'bell': (.002, .24), 'harp': (.003, .13), 'bow': (.117, .115),
    }[instrument]
    start = at * BEAT + RNG.uniform(-.006, .006)
    t = np.arange(round(RATE * (hold + 7 * release))) / RATE
    sound = np.zeros_like(t)
    if instrument == 'bow':
        # Two soft desk players, slightly independent in pitch and vibrato.
        for detune in (-.004, .004):
            vibrato = .105 * np.sin(TAU * RNG.uniform(4.6, 5.5) * t + RNG.uniform(0, TAU))
            phase = TAU * frequency * (1 + detune) * t + vibrato
            for h, amp in enumerate([.54, .25, .105, .062, .027, .014], 1):
                sound += amp * np.sin(h * phase + RNG.uniform(0, TAU))
        sound *= .85 - .15 * np.cos(TAU * t / hold)
    elif instrument == 'bell':
        # Music box tine with a higher, quickly fading flexural mode.
        for partial, amp, decay in [(1, 1, 2.25), (2.003, .11, 4.1), (3.04, .053, 8), (5.77, .043, 13)]:
            sound += amp * np.sin(TAU * frequency * partial * t) * np.exp(-decay * t)
        sound *= .93 + .07 * np.cos(TAU * 2.8 * t)
    elif instrument == 'keys':
        # Hammer attack into unison strings. The bright partials die first.
        stretch = .00022 * (frequency / 440) ** .93
        period = TAU * frequency * t
        for h, amp in enumerate([1, .43, .24, .12, .079, .057, .018, .019, .012], 1):
            phase = h * (1 + h * h * stretch) ** .5 * period
            decay = (2.31 + .59 * h + .36 * h ** 2) * (frequency / 600) ** .55
            body = .52 * np.sin(phase) + .48 * np.sin(phase * 1.00136 + .15)
            sound += body * amp * np.exp(-decay * t)
        sound += .22 * np.sin(.5 * period) * np.exp(-16 * t)
        wood = filt(RNG.normal(size=len(t)), [225, 3460], 'bandpass')
        sound += .32 * wood * np.exp(-102 * t)
    else:
        # Pizzicato and harp share the pluck, but differ in body and damping.
        bass = instrument == 'bass'
        harp = instrument == 'harp'
        pick = RNG.uniform(.17, .25) if harp else RNG.uniform(.21, .31)
        loss = 1.66 if harp else 3.1 if bass else 5.5
        bend = (.055 if bass else .022) * (1 - np.exp(-46 * t))
        phase = TAU * (frequency * t + bend)
        for h in range(1, (16 if bass else 11) + 1):
            weight = np.sin(np.pi * h * pick) / (h ** 1.35 * np.sin(np.pi * pick))
            if bass and h in [2, 3]:
                weight *= 1.45
            decay = loss + (.25 if bass else .68) * h + .012 * h ** 3
            sound += weight * np.sin(phase * h * (1 + .000045 * h ** 2)) * np.exp(-decay * t)
        sound += .14 * filt(RNG.normal(size=len(t)), [310, 2320], 'bandpass') * np.exp(-58 * t)
    sound *= -np.expm1(-t / attack) * np.exp(-np.maximum(t - hold, 0) / release)
    sound[-240:] *= np.linspace(1, 0, 240)
    place(start, sound, level * RNG.uniform(.966, 1.034), pan)


# The opening sixth and falling answer return in the final two bars.
# (beat, note, duration) with the phrase-level accents written separately.
LEAD = [
    '0:F#5:.7 .75:A5:.24 1:B5:.89 2:E6:.43 2.5:D6:.9 3.5:A5:.4',
    '0:E5:.68 .75:F#5:.22 1:G5:.43 1.5:E5:.38 2:C#5:.48 2.75:E5:.22 3:A5:.8',
    '0:F#5:.7 .75:A5:.24 1:B5:.44 1.5:D6:.39 2:F#6:.46 2.5:E6:.84 3.5:D6:.3',
    '0:C#6:.42 .5:A#5:.21 .84:B5:.13 1:C#6:.68 2:F#5:.46 2.75:E5:.24 3:F#5:.75',
    '0:B5:.86 1:A5:.41 1.5:G5:.35 2:F#5:.82 3:D5:.48 3.62:B4:.3',
    '0:E5:.35 .5:G5:.33 1:B5:.42 1.5:D6:.37 2:C#6:.72 2.75:E6:.22 3:G6:.42',
    '0:A5:.7 .75:F#5:.25 1:E5:.9 2:D5:.73 2.75:E5:.24 3:F#5:.87',
    '0:G5:.28 .5:Bb5:.33 1:D6:.7 2:C#6:.32 2.5:Bb5:.32 3:G5:.33 3.5:E5:.33',
    '0:F#5:.4 .5:A5:.27 1:D6:.3 1.5:D6:.23 2:D#6:.44 2.67:B5:.27 3:F#5:.4 3.5:B5:.35',
    '0:G5:.91 1:E5:.42 1.5:G5:.41 2:B5:.42 2.5:C#6:.37 3:E6:.67 3.75:A5:.22',
    '0:F#5:.7 .75:A5:.24 1:B5:.87 2:E6:.4 2.5:D6:.38 3:C#6:.41 3.5:A5:.4',
    '0:E5:.41 .5:F#5:.35 1:D5:2.25',
]
LEVEL = [1.0, .91, 1.01, .96, .86, 1.03, .78, .97, 1.0, 1.01, 1.05, .96]

# Each pair of bass notes and inner voicings covers two half-bars.
HARMONY = [
    ('D2', 'A2', 'A3 D4 F#4 B4', 'A3 D4 E4 F#4'),
    ('C#2', 'A2', 'A3 C#4 E4 G4', 'G3 A3 C#4 E4'),
    ('B1', 'F#2', 'B3 D4 F#4 A4', 'A3 B3 D4 F#4'),
    ('A#1', 'F#2', 'A#3 C#4 E4 F#4', 'A#3 C#4 E4 F#4'),
    ('G2', 'D2', 'B3 D4 F#4 A4', 'G3 B3 D4 A4'),
    ('E2', 'A2', 'G3 B3 D4 F#4', 'G3 A3 C#4 E4'),
    ('F#2', 'D2', 'A3 D4 E4 F#4', 'A3 D4 F#4 B4'),
    ('Bb1', 'A1', 'G3 Bb3 D4 E4', 'G3 Bb3 C#4 E4'),
    ('D2', 'D#2', 'A3 D4 F#4 A4', 'A3 B3 D#4 F#4'),
    ('E2', 'A2', 'G3 B3 D4 F#4', 'G3 B3 C#4 F#4'),
    ('D2', 'C#2', 'A3 D4 F#4 B4', 'G3 A3 C#4 E4'),
    ('A1', 'D2', 'G3 A3 C#4 E4', 'A3 D4 F#4 B4'),
]


def arrange():
    for bar, melody in enumerate(LEAD):
        for j, event in enumerate(melody.split()):
            tick, note, dur = event.split(':')
            pos = float(tick)
            at = 4 * bar + pos
            weight = LEVEL[bar] * (1 if pos % 1 == 0 else .84)
            tone(at, note, float(dur), weight * .63, pan=.035)
            if j == 0 or bar in (0, 2, 5, 9, 10, 11) or pos == 2:
                tone(at + .017, note, float(dur) + .38, weight * .152, 'bell', .23)
            if pos in (0, 2) and bar in (0, 2, 7, 8, 10, 11):
                tone(at, note[:-1] + str(int(note[-1]) - 1), .78, weight * .25, 'harp', -.35)

    for bar, (low, high, a, b) in enumerate(HARMONY):
        for half, (root, chord) in enumerate([(low, a), (high, b)]):
            at = 4 * bar + half * (1 if bar == 11 else 2)
            notes = chord.split()
            final = bar == 11 and half == 1
            weight = LEVEL[bar] * (.87 if half and not final else 1)
            tone(at, root, 2 if final else 1.24, .69 * weight, 'bass', -.08)
            tone(at + .014, root[:-1] + str(int(root[-1]) + 1), 1.1, .29 * weight, 'pluck', -.23)
            # Quiet sustained inner voices enter beneath the softer phrases.
            if bar in (0, 1, 4, 6, 7, 9, 10) or final:
                for k, note in enumerate(notes[:3]):
                    tone(at, note, 1.81 if not final else 1.55, .095 * weight, 'bow', (k - 1) * .63)
            if final:
                for k, note in enumerate('F#3 A3 D4 F#4 A4 B4 D5 F#5 A5 D6'.split()):
                    tone(at + k * .081, note, 1.87, .26 - .012 * k, 'harp', -.5 + .1 * k)
                tone(at + .729, 'D6', 1.45, .16, 'bell', .34)
                continue
            if bar == 11:
                continue
            # Short offbeat chords and a different rolling pattern for shy/thinking.
            if bar in (4, 6):
                for k, index in enumerate([0, 2, 1, 3]):
                    tone(at + .5 * k, notes[index], .9, .26 * weight, 'harp', -.38 + .21 * k)
            else:
                for k, note in enumerate(notes):
                    tick = .5 if bar in (3, 8) else 1
                    tone(at + tick + k * .018, note, .56, .21 * weight, 'pluck', -.57 + k * .32)
                if bar in (0, 1, 2, 3, 7, 8, 9, 10) and not (bar == 10 and half):
                    tone(at + (1.5 if bar in (3, 8) else .5), notes[2], .36, .155 * weight, 'pluck', .5)
        if bar in [1, 3, 7, 9]:
            tone(bar * 4 + 3.47, ['A2', 'A#2', 'B2', 'C#3'][[1, 3, 7, 9].index(bar)], .39, .29, 'bass', -.06)

    # Little harp flourishes land just short of the next cut.
    for beat, run, span in [
        (0, 'D4 F#4 A4 B4 D5', .73), (7, 'A3 C#4 E4 G4 A4 C#5', .94),
        (23, 'A4 C#5 E5 G5 A5 C#6', .85), (38, 'A3 C#4 E4 G4 A4 B4 C#5 E5 A5', 1.93),
    ]:
        notes = run.split()
        for k, note in enumerate(notes):
            tone(beat + span * k / len(notes), note, .95, .19, 'harp', -.64 + k * .14)
    # Feather-light brushes and the wooden rim of the ensemble's drum.
    for beat in range(44):
        bar = beat // 4
        if bar in (4, 6):
            continue
        t = np.arange(int(.2 * RATE)) / RATE
        if beat % 2:
            wash = filt(RNG.normal(size=len(t)), [1900, 7900], 'bandpass')
            place(beat * BEAT, wash * t * 96 * np.exp(-36 * t), .048, .36)
        if bar in (2, 3, 5, 7, 8, 9, 10):
            tick = filt(RNG.normal(size=len(t)), [4800, 9800], 'bandpass')
            place((beat + .5) * BEAT, tick * t * 215 * np.exp(-80 * t), .034, -.45)
        if beat % 2 and bar in (3, 7, 8):
            rim = np.sin(TAU * 761 * t) + .41 * np.sin(TAU * 1310 * t)
            place(beat * BEAT, rim * np.exp(-77 * t), .072, .37)


def master():
    # Early lateral reflections plus a diffuse, darker recital-room tail.
    dry = filt(STEREO, 41, 'highpass')
    out = dry.copy()
    t = np.arange(int(RATE * 1.72)) / RATE
    for side in range(2):
        random_tail = RNG.normal(size=len(t))
        tail = filt(random_tail, 3800) * np.exp(-5.6 * t)
        tail += filt(random_tail, 1500) * np.exp(-4.1 * t)
        tail *= np.clip((t - .023) * 35, 0, 1)
        ir = tail * (.208 / np.linalg.norm(tail))
        for ms, gain in [(15, .12), (29, .087), (46, -.061), (68, .048)]:
            ir[round(RATE * (.001 * ms + RNG.uniform(-.003, .004)))] += gain
        feed = .34 * dry[:, side] + .66 * dry[:, 1 - side]
        out[:, side] += signal.fftconvolve(feed, ir)[:N]
    out = filt(out, 14400, order=3)
    # Linked stereo compression. A smooth lookahead envelope keeps the piano attack.
    volume = np.max(np.abs(out), axis=1)
    envelope = ndimage.maximum_filter1d(volume, size=round(.052 * RATE))
    for _ in range(2):
        envelope = ndimage.uniform_filter1d(envelope, size=round(.024 * RATE))
    out /= np.maximum(1, envelope[:, None] / .62) ** .31
    out = np.tanh(out * .67)
    out[:240] *= np.linspace(0, 1, 240)[:, None]
    end = round(.565 * RATE)
    out[-end:] *= np.cos(np.linspace(0, np.pi / 2, end))[:, None] ** 2
    return out * (10 ** (-4.0 / 20) / np.max(np.abs(out)))


def main():
    arrange()
    music = master()
    assert music.shape == (24 * RATE, 2) and np.isfinite(music).all()
    assert np.max(np.abs(music)) < 1 and np.max(np.abs(music[[0, -1]])) < 1e-7
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    packed = np.rint(music * (2 ** 23 - 1)).astype('<i4', order='C').view('u1').reshape(-1, 4)
    with wave.open(str(OUTPUT), 'wb') as f:
        f.setparams((2, 3, RATE, N, 'NONE', 'not compressed'))
        f.writeframes(packed[:, :3].tobytes())
    print(OUTPUT)
    print(f'{N / RATE:.3f}s, stereo PCM24, peak {20 * np.log10(abs(music).max()):.2f} dBFS')


if __name__ == '__main__':
    main()
