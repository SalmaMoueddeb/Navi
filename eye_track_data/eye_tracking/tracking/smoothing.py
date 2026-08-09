"""
Signal smoothing filters for reducing jitter in eye tracking data.

Provides two filter implementations:
  - Moving Average: Simple sliding window average.
  - One Euro Filter: Adaptive low-pass filter that adjusts cutoff
    frequency based on signal speed (less lag for fast movements,
    more smoothing for slow movements).
"""

import math
from collections import deque
from typing import Optional, Tuple

from config import SmoothingSettings


class MovingAverageFilter:
    """
    Simple sliding window moving average filter.

    Maintains separate buffers for each coordinate dimension.
    """

    def __init__(self, window_size: int = 5) -> None:
        self._window_size = max(1, window_size)
        self._buffer_x: deque = deque(maxlen=self._window_size)
        self._buffer_y: deque = deque(maxlen=self._window_size)

    def apply(self, x: float, y: float) -> Tuple[float, float]:
        """
        Apply moving average to a 2D coordinate.

        Returns:
            Smoothed (x, y) values.
        """
        self._buffer_x.append(x)
        self._buffer_y.append(y)

        avg_x = sum(self._buffer_x) / len(self._buffer_x)
        avg_y = sum(self._buffer_y) / len(self._buffer_y)
        return avg_x, avg_y

    def reset(self) -> None:
        """Clear the filter buffers."""
        self._buffer_x.clear()
        self._buffer_y.clear()


class _LowPassFilter:
    """First-order low-pass filter used internally by One Euro Filter."""

    def __init__(self, alpha: float = 1.0) -> None:
        self._alpha = alpha
        self._prev: Optional[float] = None
        self._initialized = False

    @property
    def prev(self) -> float:
        return self._prev if self._prev is not None else 0.0

    def apply(self, value: float, alpha: Optional[float] = None) -> float:
        """Apply low-pass filter with optional dynamic alpha."""
        a = alpha if alpha is not None else self._alpha
        if not self._initialized:
            self._prev = value
            self._initialized = True
            return value

        result = a * value + (1.0 - a) * self._prev
        self._prev = result
        return result

    def reset(self) -> None:
        self._prev = None
        self._initialized = False


class OneEuroFilter:
    """
    One Euro Filter for adaptive signal smoothing.

    Adapts the cutoff frequency based on the speed of the signal:
    - Slow movements → lower cutoff → more smoothing
    - Fast movements → higher cutoff → less lag

    Reference: Casiez et al., "1€ Filter: A Simple Speed-based Low-pass Filter
    for Noisy Input in Interactive Systems" (CHI 2012).
    """

    def __init__(
        self,
        min_cutoff: float = 1.0,
        beta: float = 0.007,
        d_cutoff: float = 1.0,
    ) -> None:
        self._min_cutoff = min_cutoff
        self._beta = beta
        self._d_cutoff = d_cutoff

        # One filter per dimension
        self._x_filter = _LowPassFilter()
        self._dx_filter = _LowPassFilter()
        self._y_filter = _LowPassFilter()
        self._dy_filter = _LowPassFilter()

        self._prev_timestamp: Optional[float] = None

    @staticmethod
    def _alpha(cutoff: float, dt: float) -> float:
        """Compute smoothing factor from cutoff frequency and time delta."""
        tau = 1.0 / (2.0 * math.pi * cutoff)
        return 1.0 / (1.0 + tau / max(dt, 1e-9))

    def apply(
        self, x: float, y: float, timestamp: float
    ) -> Tuple[float, float]:
        """
        Apply One Euro Filter to a 2D coordinate.

        Args:
            x: Raw x coordinate.
            y: Raw y coordinate.
            timestamp: Current timestamp in seconds.

        Returns:
            Smoothed (x, y) values.
        """
        if self._prev_timestamp is None:
            self._prev_timestamp = timestamp
            self._x_filter.apply(x)
            self._dx_filter.apply(0.0)
            self._y_filter.apply(y)
            self._dy_filter.apply(0.0)
            return x, y

        dt = timestamp - self._prev_timestamp
        if dt < 1e-9:
            dt = 1.0 / 30.0  # fallback to 30 FPS
        self._prev_timestamp = timestamp

        # Filter X
        dx = (x - self._x_filter.prev) / dt
        edx = self._dx_filter.apply(dx, self._alpha(self._d_cutoff, dt))
        cutoff_x = self._min_cutoff + self._beta * abs(edx)
        filtered_x = self._x_filter.apply(x, self._alpha(cutoff_x, dt))

        # Filter Y
        dy = (y - self._y_filter.prev) / dt
        edy = self._dy_filter.apply(dy, self._alpha(self._d_cutoff, dt))
        cutoff_y = self._min_cutoff + self._beta * abs(edy)
        filtered_y = self._y_filter.apply(y, self._alpha(cutoff_y, dt))

        return filtered_x, filtered_y

    def reset(self) -> None:
        """Reset filter state."""
        self._x_filter.reset()
        self._dx_filter.reset()
        self._y_filter.reset()
        self._dy_filter.reset()
        self._prev_timestamp = None


class SmoothingFilter:
    """
    Facade that selects between MovingAverage and OneEuro
    based on configuration.
    """

    def __init__(self, settings: SmoothingSettings) -> None:
        self._enabled = settings.enabled
        self._method = settings.method

        if self._method == "one_euro":
            self._filter = OneEuroFilter(
                min_cutoff=settings.min_cutoff,
                beta=settings.beta,
                d_cutoff=settings.d_cutoff,
            )
        else:
            self._filter = MovingAverageFilter(window_size=settings.window_size)

        self._timestamp: float = 0.0

    def apply(
        self, x: float, y: float, timestamp: float = 0.0
    ) -> Tuple[float, float]:
        """Apply the configured smoothing filter."""
        if not self._enabled:
            return x, y

        if isinstance(self._filter, OneEuroFilter):
            return self._filter.apply(x, y, timestamp)
        else:
            return self._filter.apply(x, y)

    def reset(self) -> None:
        """Reset the filter state."""
        self._filter.reset()
