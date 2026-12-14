"""Offline synthesis of Overheat's original duel cues. Python standard library only."""
from pathlib import Path
import math
import random
import struct
import wave

OUT = Path(__file__).resolve().parents[1] / "public" / "sfx"
OUT.mkdir(exist_ok=True, parents=True)
SR = 44100
TAU = math.tau


class Cue:
    def __init__(self, length):
        self.pcm = [0.] * int(SR * length)
        self.rng = random.Random(907)

    def layer(self, offset, seconds, amp, f, end=None, rise=.005, decay=4., noise=False):
        # Sweep the instantaneous frequency exponentially. A noisy layer uses
        # the same sweep as the centre of a damped resonator.
        at = int(offset*SR)
        frames = int(seconds*SR)
        speed = math.log((end or f)/f) / frames
        phase = z1 = z2 = 0.
        for i in range(min(frames, len(self.pcm)-at)):
            t = i / frames
            w = TAU*f*math.exp(speed*i)/SR
            env = min(i/(rise*SR), 1., (frames-i)/500) * math.exp(-decay*t)
            if noise:
                damp = math.exp(-.36*w)
                z = (1-damp)*self.rng.uniform(-1, 1) + 2*damp*math.cos(w)*z1 - damp*damp*z2
                z1, z2 = z, z1
                sample = (z-z2) / math.sqrt(max(.01, 1-damp))
            else:
                phase += w
                sample = math.sin(phase)
            self.pcm[at+i] += env * amp * sample

    def save(self, name, peak):
        # Very short early reflections, all tails fade before the next card.
        for i in range(len(self.pcm)-1, 0, -1):
            for n, gain in ((811, .11), (1549, .07), (2609, .045)):
                if n <= i:
                    self.pcm[i] += gain*self.pcm[i-n]
        scale = peak * 32767 / max(map(abs, self.pcm))
        samples = (round(v*scale*min(1., (len(self.pcm)-i)/900)) for i,v in enumerate(self.pcm))
        with wave.open(str(OUT / (name + ".wav")), "wb") as wav:
            wav.setparams((1, 2, SR, 0, 'NONE', 'PCM'))
            wav.writeframes(struct.pack("<%dh" % len(self.pcm), *samples))


flip = Cue(.47)
flip.layer(0,.23,.65,950,6300,.087,3,True)
flip.layer(.08,.17,.33,5100,1400,.025,3,True)
flip.layer(.345,.10,.85,830,230,.002,6,True)
flip.layer(.356,.10,.22,1360,1040,.003,5)
flip.save("flip",.39)
play = Cue(.65)
play.layer(0,.41,1.1,330,3500,.14,2.9,True)
for i,f in enumerate((440,660,880,1320)):
    play.layer(.14+i*.032,.39,.13/(1+i*.22),f*.81,f,.04,4.2)
play.save("play",.42)
for name,root in (("hurt",80),("land",115)):
    thud = Cue(.44)
    thud.layer(0,.29,.6,1250,100,.002,6,True)
    thud.layer(0,.41,.66,root*2.7,root*.43,.006,5)
    thud.layer(.014,.32,.47,root*1.6,root*.52,.01,4)
    if name == "hurt":
        thud.layer(.037,.31,.55,320,100,.018,4,True)
    thud.save(name,.59)
attack = Cue(.56)
attack.layer(0,.34,1.1,370,5300,.16,2,True)
attack.layer(.12,.39,.87,3900,165,.05,4,True)
attack.layer(.135,.28,.21,930,135,.02,5)
attack.save("attack",.47)
guard = Cue(.59)
guard.layer(0,.19,.91,3000,430,.002,6,True)
for f,a in ((185,.43),(489,.25),(874,.22),(1841,.18),(3551,.13)):
    guard.layer(.012,.56,a,f,f*.982,.002,5)
guard.save("defend",.53)
burst = Cue(.78)
burst.layer(0,.46,.8,4700,300,.002,6,True)
burst.layer(.019,.51,.59,235,49,.01,6)
for i in range(29):
    t = .025+burst.rng.random()**2*.40
    f = burst.rng.uniform(1100,5100)
    burst.layer(t,.23,.16,f,f*.9,.001,6)
    burst.layer(t,.075,.34,f,780,.001,6,True)
burst.save("shatter",.66)
fade = Cue(.89)
fade.layer(.01,.78,.8,4000,240,.18,3.1,True)
for i,f in enumerate((1046.5,783.99,622.25,523.25,392)):
    fade.layer(.012+i*.058,.57,.15,f,f*.34,.04,3.6)
    fade.layer(.015+i*.058,.49,.09,f*2.005,f*1.6,.029,5)
fade.save("dissolve",.52)
