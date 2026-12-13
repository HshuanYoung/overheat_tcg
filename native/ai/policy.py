"""CPU-only residual policy. No saved training examples or framework runtime."""
from dataclasses import dataclass
from math import exp, isfinite, log, sqrt, tanh
from random import Random

from actions import FEATURE_NAMES, features

WIDTH = 16
INPUTS = len(FEATURE_NAMES)
STRIDE = INPUTS + 2  # input coefficients, bias and output coefficient
SIZE = WIDTH * STRIDE
FORMAT = "overheat-policy-v1"


@dataclass
class Decision:
    seat: int
    inputs: list[list[float]]
    hidden: list[list[float]]
    probabilities: list[float]
    chosen: int


class Policy:
    def __init__(self, seed: int):
        rng = Random(seed)
        scale = sqrt(6 / (INPUTS + WIDTH))
        self.weights = [rng.uniform(-scale, scale) for _ in range(SIZE)]
        for j in range(0, SIZE, STRIDE):
            self.weights[j + INPUTS] = 0.0
            # Start with exactly the engine's greedy policy.
            self.weights[j + INPUTS + 1] = 0.0
        self.moment = [0.0] * SIZE
        self.variance = [0.0] * SIZE
        self.updates = 0

    def dump(self) -> dict:
        return dict(format=FORMAT, features=list(FEATURE_NAMES), width=WIDTH, weights=self.weights,
                    updates=self.updates, moment=self.moment, variance=self.variance)

    @classmethod
    def load(cls, data: dict):
        if (data["format"] != FORMAT or data["features"] != list(FEATURE_NAMES)
                or data["width"] != WIDTH or type(data["updates"]) is not int or data["updates"] < 0):
            raise ValueError("incompatible model")
        model = cls(0)
        for key in ("weights", "moment", "variance"):
            values = data[key]
            if len(values) != SIZE or not all(isfinite(x) for x in values):
                raise ValueError("invalid model parameters")
            setattr(model, key, list(values))
        if min(model.variance) < 0:
            raise ValueError("invalid optimizer")
        model.updates = data["updates"]
        return model

    def forward(self, x: list[float]):
        w = self.weights
        active = [(i, value) for i, value in enumerate(x) if value]
        hidden = [tanh(w[j + INPUTS] + sum(w[j + i] * value for i, value in active))
                  for j in range(0, SIZE, STRIDE)]
        return hidden, sum(h * w[(k+1)*STRIDE-1] for k, h in enumerate(hidden))

    def choose(self, view, moves, rng: Random | None):
        vectors = [features(view, ids) for ids in moves]
        hidden, logits = zip(*(self.forward(x) for x in vectors))
        scores = list(logits)
        # Keep exploration near the baseline even for large menus. In the
        # frozen benchmark a small margin breaks ties towards the baseline.
        if moves[0] == view["suggested"]:
            scores[0] += log(3 * (len(scores)-1)) if rng and len(scores) > 1 else .18
        if rng is None:
            return max(range(len(scores)), key=scores.__getitem__), None
        peak = max(scores)
        weights = [exp(score-peak) for score in scores]
        total = sum(weights)
        probs = [p/total for p in weights]
        pick = rng.choices(range(len(scores)), weights=probs)[0]
        return pick, Decision(view["actor"], vectors, list(hidden), probs, pick)

    def gradient(self, records: list[Decision], winner: int):
        # REINFORCE, relative to the seat which made each decision. Only the
        # final engine verdict supplies the reward, never a heuristic score.
        grad = [0.0] * SIZE
        for age, d in enumerate(reversed(records)):
            reward = (1 if winner == d.seat else -1) * (.997 ** age)
            for i, (x, hs, p) in enumerate(zip(d.inputs, d.hidden, d.probabilities)):
                slope = reward * (float(i == d.chosen) - p)
                active = [(j, v) for j, v in enumerate(x) if v]
                for k, h in enumerate(hs):
                    start = k*STRIDE
                    bias = start + INPUTS
                    grad[bias+1] += slope*h
                    delta = slope*self.weights[bias+1]*(1-h*h)
                    grad[bias] += delta
                    for j, v in active:
                        grad[start+j] += delta*v
        return [value / max(len(records), 1) for value in grad]

    def learn(self, records: list[Decision], winner: int) -> None:
        if winner not in (0, 1) or not records:
            return
        g = self.gradient(records, winner)
        norm = max(1.0, sqrt(sum(v*v for v in g)))
        self.updates += 1
        # Bias-corrected Adam ascent with a bounded game-level gradient.
        step = .008 * sqrt(1-.999**self.updates) / (1-.9**self.updates)
        for i, value in enumerate(g):
            value /= norm
            self.moment[i] = .9*self.moment[i] + .1*value
            self.variance[i] = .999*self.variance[i] + .001*value*value
            self.weights[i] += step*self.moment[i] / (sqrt(self.variance[i]) + 1e-8)
