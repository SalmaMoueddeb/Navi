"""
Eye openness estimation.

Normalizes the Eye Aspect Ratio to a [0.0, 1.0] probability
where 0.0 = fully closed and 1.0 = fully open.
"""

from config import OpennessSettings
from utils import clamp


class OpennessEstimator:
    """
    Estimates eye openness probability from the EAR value.

    Uses configurable min/max EAR values for normalization.
    """

    def __init__(self, settings: OpennessSettings) -> None:
        self._ear_min = settings.ear_min
        self._ear_max = settings.ear_max

    def estimate(self, ear: float) -> float:
        """
        Convert EAR to openness probability.

        Args:
            ear: Eye Aspect Ratio value.

        Returns:
            Openness probability in [0.0, 1.0].
        """
        if self._ear_max <= self._ear_min:
            return 1.0 if ear > self._ear_min else 0.0

        openness = (ear - self._ear_min) / (self._ear_max - self._ear_min)
        return round(clamp(openness, 0.0, 1.0), 2)
