import json
import unittest
from unittest.mock import patch

import relay


class DolbyVisionTests(unittest.TestCase):
    def options(self, profile=None, rpu=None, mode="copy", stream_index=1):
        video = {"index": 1, "codec_type": "video", "codec_name": "hevc",
                 "width": 3840, "height": 2160, "pix_fmt": "yuv420p10le"}
        if profile is not None:
            video["side_data_list"] = [{"dv_profile": profile}]
        frames = []
        if rpu is not None:
            frames.append({"stream_index": stream_index, "side_data_list": [
                {"side_data_type": "Dolby Vision Metadata", "vdr_rpu_profile": rpu,
                 "bl_video_full_range_flag": 1}]})
        with patch("relay.subprocess.run") as run, patch("relay.QSV", True):
            run.return_value.stdout = json.dumps({"streams": [video], "frames": frames})
            info = relay.probe("fixture")
            run.assert_called_once()
            return relay.video_options(info["video"][0], mode)

    def test_profile_five_preserves_uhd_and_outputs_standard_pq(self):
        inputs, output = self.options(profile=5)
        self.assertIn("opencl=ocl@va", inputs)
        self.assertIn("hevc_vaapi", output)
        filters = output[output.index("-vf") + 1]
        self.assertIn("apply_dovi=1", filters)
        self.assertIn("smpte2084", filters)
        self.assertNotIn("scale_vaapi", filters)

    def test_untagged_profile_five_uses_frame_metadata(self):
        _, output = self.options(rpu=0)
        self.assertIn("hevc_vaapi", output)

    def test_compat_applies_dolby_metadata_before_sdr_output(self):
        _, output = self.options(profile=5, mode="compat")
        self.assertIn("h264_vaapi", output)
        filters = output[output.index("-vf") + 1]
        self.assertIn("1920:h=1080", filters)
        self.assertIn("apply_dovi=1", filters)
        self.assertIn("bt709", filters)

    def test_other_hevc_stays_on_copy_path(self):
        for args in [{}, {"profile": 8}, {"profile": 7}, {"rpu": 1},
                     {"rpu": 0, "stream_index": 2}, {"profile": 8, "rpu": 0}]:
            with self.subTest(args=args):
                self.assertEqual(self.options(**args), ([], ["-c:v", "copy"]))


if __name__ == "__main__":
    unittest.main()
