#!/usr/bin/env python3
"""Start a separate V10 synthetic demo using the inherited Saltcorn setup."""
import subprocess
import sys

from prepare_v9 import main


if __name__ == "__main__":
    try:
        main(version=10)
    except subprocess.CalledProcessError as error:
        sys.exit(error.returncode)
    except FileNotFoundError as error:
        sys.exit(f"V10 could not find a required command or file: {error.filename}")
