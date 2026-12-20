import threading
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch

from asset_pipeline.runtime import Runtime


class FingerprintConcurrencyTest(unittest.TestCase):
    def runtime(self):
        runtime = Runtime.__new__(Runtime)
        runtime.config = {}
        runtime.version = 'current'
        runtime._fingerprint_guard = threading.Lock()
        runtime._last_fingerprint_check = 0
        runtime._completed_scans = 0
        runtime._last_current = False
        return runtime

    def test_overlapping_forced_checks_share_scan_but_later_force_is_fresh(self):
        runtime = self.runtime()
        entered, release = threading.Event(), threading.Event()
        def scan(_config):
            entered.set()
            self.assertTrue(release.wait(3))
            return 'current', {}
        with patch('asset_pipeline.runtime.fingerprint', side_effect=scan) as fingerprint:
            with ThreadPoolExecutor(max_workers=5) as pool:
                first = pool.submit(runtime.current, True, True)
                self.assertTrue(entered.wait(3))
                rest = [pool.submit(runtime.current, True, True) for _ in range(4)]
                # All requests enter current() while the first disk scan is held.
                time.sleep(.05)
                release.set()
                self.assertTrue(first.result())
                self.assertTrue(all(job.result() for job in rest))
            self.assertEqual(fingerprint.call_count, 1)
            self.assertTrue(runtime.current())
            self.assertEqual(fingerprint.call_count, 1)
            fingerprint.side_effect = lambda _: ('updated', {})
            self.assertFalse(runtime.current(force=True))
            self.assertEqual(fingerprint.call_count, 2)

    def test_sequential_status_requests_on_same_clock_tick_detect_changes(self):
        runtime = self.runtime()
        with patch('asset_pipeline.runtime.time') as clock, \
                patch('asset_pipeline.runtime.fingerprint', side_effect=[('current', {}), ('updated', {})]) as scan:
            clock.monotonic.return_value = 42.0
            self.assertTrue(runtime.current(force=True, coalesce=True))
            self.assertTrue(runtime.current())  # Fast polling still uses the cached result.
            self.assertFalse(runtime.current(force=True, coalesce=True))
            self.assertEqual(scan.call_count, 2)

    def test_publication_force_does_not_share_an_overlapping_scan(self):
        runtime = self.runtime()
        entered, release = threading.Event(), threading.Event()
        def scan(_config):
            entered.set()
            self.assertTrue(release.wait(3))
            return 'current', {}
        with patch('asset_pipeline.runtime.fingerprint', side_effect=scan) as fingerprint:
            with ThreadPoolExecutor(max_workers=2) as pool:
                status = pool.submit(runtime.current, True, True)
                self.assertTrue(entered.wait(3))
                publication = pool.submit(runtime.current, True)
                time.sleep(.05)
                release.set()
                self.assertTrue(status.result())
                self.assertTrue(publication.result())
            self.assertEqual(fingerprint.call_count, 2)

    def test_failed_scan_does_not_publish_a_fresh_result(self):
        runtime = self.runtime()
        with patch('asset_pipeline.runtime.fingerprint', side_effect=OSError('changed')):
            with self.assertRaises(OSError):
                runtime.current(force=True)
        self.assertEqual(runtime._last_fingerprint_check, 0)
        with patch('asset_pipeline.runtime.fingerprint', return_value=('updated', {})):
            self.assertFalse(runtime.current())


if __name__ == '__main__':
    unittest.main()
