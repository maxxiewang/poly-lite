import argparse
import tempfile
import unittest
from pathlib import Path

from run_alpha158_walkforward_baseline import validate_environment


class WalkForwardRunnerTests(unittest.TestCase):
    def test_rejects_excessive_threads_before_training(self):
        with tempfile.TemporaryDirectory() as directory:
            args = argparse.Namespace(stockdb_root=Path(directory), threads=7)
            with self.assertRaises(SystemExit):
                validate_environment(args)


if __name__ == "__main__":
    unittest.main()
