"""
conftest.py — shared pytest fixtures and path setup.

Ensures the eye_tracking package root is on sys.path
so that absolute imports work from the tests/ directory.
"""

import os
import sys

# Add the eye_tracking package root to sys.path
_package_root = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if _package_root not in sys.path:
    sys.path.insert(0, _package_root)
