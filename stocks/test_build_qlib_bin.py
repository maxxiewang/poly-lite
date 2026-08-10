import tempfile
import unittest
from pathlib import Path

import numpy as np
import pandas as pd

from build_qlib_bin import write_feature_bin


class QlibBinWriterTests(unittest.TestCase):
    def test_binary_layout_has_offset_then_float32_values(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "close.day.bin"
            write_feature_bin(pd.Series([1.0, np.nan, 1.25]), 17, path)
            result = np.fromfile(path, dtype="<f4")
        self.assertEqual(result.dtype, np.dtype("float32"))
        self.assertEqual(result[0], 17.0)
        self.assertEqual(result[1], 1.0)
        self.assertTrue(np.isnan(result[2]))
        self.assertEqual(result[3], 1.25)


if __name__ == "__main__":
    unittest.main()
