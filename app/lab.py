"""Jiwa's scripted private draft regression. No desktop input or microphone."""
import queue, sys, time
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[2]/'Beta'))
from live_bridge import Bridge
b=Bridge()
b.worker.start()
deadline=time.monotonic()+14
try:
    while time.monotonic()<deadline:
        kind,value=b.out.get(timeout=8)
        if kind=='draft':
            print(value,flush=True)
        if kind=='stats' and value[2]>=2 and value[1]>=2:
            assert b.draft=='Project meeting Monday at four'
            print('%s s audio / %s frames / %s calls'%value,flush=True)
            break
        if kind in ('error','closed'):
            raise RuntimeError('Bridge failed')
    else:
        raise TimeoutError
finally:
    b.stop.set()
    b.worker.join(2)
