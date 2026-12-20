"""Serialized stdio RPC to one mounted parser; no credentials in argv or logs."""
import json
import os
import queue
import subprocess
import threading
from pathlib import Path
from adapters.package_paths import CONTENT_ROOTS, REFERENCE_ROOTS


class ParserWorker:
    def __init__(self, executable, config, temp_directory=None):
        self.lock = threading.Lock()
        self.responses = queue.Queue()
        env = os.environ.copy()
        if temp_directory:
            Path(temp_directory).mkdir(parents=True, exist_ok=True)
            env.update(TEMP=str(Path(temp_directory).resolve()), TMP=str(Path(temp_directory).resolve()))
        self.process = subprocess.Popen([str(executable)], stdin=subprocess.PIPE, stdout=subprocess.PIPE, env=env,
            stderr=subprocess.DEVNULL, text=True, encoding='utf-8',
            creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0)
        def reader():
            for line in self.process.stdout:
                try:
                    self.responses.put(json.loads(line))
                except ValueError:
                    self.responses.put({'ok': False, 'error': 'Invalid worker response'})
            self.responses.put({'ok': False, 'error': 'Parser worker exited'})
        threading.Thread(target=reader, daemon=True).start()
        self.info = self.request({'op': 'init', **{k: config[k] for k in ('gameRoot', 'keysFile', 'usmapFile')}}, timeout=120)

    def request(self, message, timeout=360):
        with self.lock:
            self.process.stdin.write(json.dumps(message, ensure_ascii=False) + '\n')
            self.process.stdin.flush()
            try:
                result = self.responses.get(timeout=timeout)
            except queue.Empty:
                self.close()
                raise ValueError('常驻解析器超时') from None
            if not result.get('ok'):
                raise ValueError('常驻解析器失败：' + result.get('error', 'Unknown error'))
            return result

    def export(self, packages, output, fmt):
        result = self.request({'op': 'export', 'packages': packages, 'output': str(Path(output).resolve()), 'format': fmt})
        # CUE4Parse exports plugin assets under their virtual mount name.
        # Publish them at the same archive paths used by JSON and asset URLs.
        for reference, content in zip(REFERENCE_ROOTS[1:], CONTENT_ROOTS[1:]):
            source = Path(output) / reference.strip('/')
            if not source.is_dir():
                continue
            for file in source.rglob('*'):
                if file.is_file():
                    target = Path(output) / content / file.relative_to(source)
                    target.parent.mkdir(parents=True, exist_ok=True)
                    os.replace(file, target)
        if result.get('errors') and fmt == 'json':
            raise ValueError('解析器无法转换：' + '; '.join(result['errors'][:8]))
        return result

    def close(self):
        if self.process.poll() is None:
            try:
                self.process.stdin.close()
                self.process.wait(timeout=5)
            except (OSError, subprocess.TimeoutExpired):
                self.process.kill()  # only this object's own worker, never an external parser
                self.process.wait()
