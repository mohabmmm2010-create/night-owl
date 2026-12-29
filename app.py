import os, io, json, uuid, math, ast, operator, threading, subprocess, tempfile, asyncio, requests
import matplotlib; matplotlib.use('Agg')
from matplotlib import mathtext, rcParams
from PIL import Image, ImageDraw, ImageFont
from flask import Flask, request, jsonify, send_file
rcParams['mathtext.fontset'] = 'cm'
app = Flask(__name__); JOBS = {}; GATE = threading.Semaphore(1); FPS = 30; MAX_SEC = 180
C = dict(white='#ffffff', yellow='#fff23a', purple='#b59be0', pink='#f0a0bc', blue='#6cc7ff', green='#8ee08e', gray='#4a4a4a')
FONT = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'
OUT = tempfile.gettempdir()

PROMPT = '''You write narrated math/science animations like 3Blue1Brown. Reply with JSON only:
{"scenes":[{"title":"short","say":"narration, 1-4 sentences","items":[...]}]}
Items, drawn in order, on a plane where x and y run from -5 to 5:
{"type":"axes"} {"type":"circle","c":[x,y],"r":n} {"type":"arc","c":[x,y],"r":n,"from":deg,"to":deg}
{"type":"line","p":[[x,y],...],"dashed":false} {"type":"dot","at":[x,y]} {"type":"plot","f":"sin(x)"}
{"type":"label","at":[x,y],"tex":"\\\\cos t"} {"type":"eq","tex":"a^2+b^2=c^2"}
Each may have "color": white|yellow|purple|pink|blue|green|gray. tex is simple matplotlib mathtext, no $.
Every scene redraws everything it needs. At most 400 narration words in total. Use the language of the request.'''

def storyboard(topic):
    r = requests.post('https://integrate.api.nvidia.com/v1/chat/completions', timeout=600,
        headers={'Authorization': 'Bearer ' + os.environ['NVIDIA_API_KEY']},
        json={'model': 'nvidia/nemotron-3-ultra-550b-a55b', 'max_tokens': 16000, 'temperature': .3,
              'messages': [{'role': 'system', 'content': PROMPT}, {'role': 'user', 'content': topic}]})
    r.raise_for_status()
    t = r.json()['choices'][0]['message']['content']
    return json.loads(t[t.index('{'):t.rindex('}') + 1])['scenes'][:20]

OPS = {ast.Add: operator.add, ast.Sub: operator.sub, ast.Mult: operator.mul, ast.Div: operator.truediv, ast.Pow: operator.pow, ast.USub: operator.neg}
def calc(n, x):  # safe formula reader: the model's text is never executed
    if isinstance(n, ast.Constant): return float(n.value)
    if isinstance(n, ast.Name): return {'x': x, 'pi': math.pi, 'e': math.e}[n.id]
    if isinstance(n, ast.BinOp): return OPS[type(n.op)](calc(n.left, x), calc(n.right, x))
    if isinstance(n, ast.UnaryOp): return OPS[type(n.op)](calc(n.operand, x))
    if isinstance(n, ast.Call) and n.func.id in ('sin','cos','tan','sqrt','log','exp','fabs'):
        return getattr(math, n.func.id)(calc(n.args[0], x))
    raise ValueError

def math_img(s, color, size):
    # drawn black on white, then used as a mask, so any colour (white too) works
    try:
        b = io.BytesIO(); mathtext.math_to_image(f'${s}$', b, dpi=size * 15, color='black', format='png')
        mask = Image.open(b).convert('L').point(lambda v: 255 - v)
        im = Image.new('RGBA', mask.size, color); im.putalpha(mask); return im
    except Exception:
        return words(s, color, size * 2.5)

def words(s, color, px):
    f = ImageFont.truetype(FONT, max(8, int(px)))
    box = f.getbbox(s); im = Image.new('RGBA', (box[2] + 4, box[3] + 4))
    ImageDraw.Draw(im).text((2, 2), s, font=f, fill=color); return im

def paste(img, sprite, cx, cy, alpha, maxw):
    if sprite.width > maxw: sprite = sprite.resize((int(maxw), int(sprite.height * maxw / sprite.width)))
    a = sprite.getchannel('A').point(lambda v: int(v * alpha))
    img.paste(sprite, (int(cx - sprite.width / 2), int(cy - sprite.height / 2)), a)

def frame(scene, t, W, H):
    S = 2; w, h = W * S, H * S; img = Image.new('RGB', (w, h), '#1e1e1e'); d = ImageDraw.Draw(img)
    items = scene.get('items', [])[:30]; eqs = [i for i in items if i.get('type') == 'eq']
    wide = W > H; u = min(w, h); lw = max(2, u // 360); fs = u // 50
    side = min(h * .76, w * .56) if wide else min(w * .92, h * .55)
    ox, oy = (w * .32, h * .56) if wide and eqs else (w / 2, h * .5)
    P = lambda p: (ox + p[0] * side / 10, oy - p[1] * side / 10)
    paste(img, words(str(scene.get('title', '')), '#ffffff', u / 22), w / 2, h * .08, min(1, t * 6), w * .9)
    n = max(1, len(items)); ei = 0
    for i, it in enumerate(items):
        p = min(1, max(0, t / .7 * n - i))
        if it.get('type') == 'eq': ei += 1
        if p <= 0: continue
        try:
            k = it['type']; col = C.get(it.get('color'), C['white']); pts = None
            if k == 'axes':
                for a, b in (((-4.8, 0), (4.8, 0)), ((0, -4.8), (0, 4.8))):
                    end = (a[0] + (b[0] - a[0]) * p, a[1] + (b[1] - a[1]) * p)
                    d.line([P(a), P(end)], fill='#dddddd', width=max(1, lw // 2))
                    x, y = P(end); z = lw * 4
                    d.polygon([(x + z, y), (x - z, y - z), (x - z, y + z)] if b[0] else [(x, y - z), (x - z, y + z), (x + z, y + z)], fill=col)
            elif k in ('circle', 'arc'):
                a0, a1 = (it.get('from', 0), it.get('to', 360)) if k == 'arc' else (0, 360)
                c, r = it['c'], it['r']
                pts = [(c[0] + r * math.cos(math.radians(a0 + (a1 - a0) * j / 120)), c[1] + r * math.sin(math.radians(a0 + (a1 - a0) * j / 120))) for j in range(121)]
            elif k == 'line': pts = it['p']
            elif k == 'plot':
                tree = ast.parse(str(it['f'])[:80].replace('^', '**'), mode='eval').body; pts = []
                for j in range(201):
                    x = -4.8 + 9.6 * j / 200
                    try:
                        y = calc(tree, x)
                        if isinstance(y, float) and abs(y) <= 5: pts.append((x, y))
                    except (ValueError, ZeroDivisionError, OverflowError): pass
            elif k == 'dot':
                x, y = P(it['at']); z = lw * 3 * p; d.ellipse([x - z, y - z, x + z, y + z], fill=col)
            elif k == 'label': paste(img, math_img(it['tex'], col, fs), *P(it['at']), p, w * .4)
            elif k == 'eq':
                x, y = (w * .79, h * .25 + ei * h * .11) if wide else (w / 2, h * .76 + ei * h * .055)
                paste(img, math_img(it['tex'], col, fs), x, y, p, w * (.38 if wide else .9))
            if pts and len(pts) > 1:
                # grow the path by length of segments
                q = (len(pts) - 1) * p; m = int(q); shown = [P(v) for v in pts[:m + 1]]
                if m < len(pts) - 1:
                    a, b, f = pts[m], pts[m + 1], q - m
                    shown.append(P((a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f)))
                if it.get('dashed'):
                    for a, b in zip(shown, shown[1:]):
                        steps = max(1, int(math.dist(a, b) / (lw * 6)))
                        for j in range(steps):
                            at = lambda f: (a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f)
                            d.line([at(j / steps), at((j + .5) / steps)], fill=col, width=lw)
                else: d.line(shown, fill=col, width=lw, joint='curve')
        except Exception: pass  # one bad item never kills the video
    return img.resize((W, H), Image.LANCZOS)

def speak(text, path):
    try:
        import edge_tts
        voice = 'ar-EG-SalmaNeural' if any('\u0600' <= c <= '\u06ff' for c in text) else 'en-US-AndrewNeural'
        asyncio.run(edge_tts.Communicate(text, voice).save(path + '.mp3')); return path + '.mp3'
    except Exception:
        v = 'ar' if any('\u0600' <= c <= '\u06ff' for c in text) else 'en'
        subprocess.run(['espeak-ng', '-v', v, '-s', '150', '-w', path + '.wav', text], check=True); return path + '.wav'

def seconds(p):
    return float(subprocess.check_output(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', p]))

def render(scenes, W, H, out, progress=lambda p: None, voice=speak):
    with tempfile.TemporaryDirectory() as tmp:
        parts, used = [], 0.0
        for i, s in enumerate(scenes):
            left = MAX_SEC - used
            if left < 2: break
            audio = voice(str(s.get('say', ' '))[:900], f'{tmp}/a{i}')
            dur = min(left, seconds(audio) + .4); used += dur; total = max(1, int(dur * FPS))
            part = f'{tmp}/{i}.mp4'
            ff = subprocess.Popen(['ffmpeg', '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{W}x{H}', '-r', str(FPS), '-i', '-',
                '-i', audio, '-af', 'apad', '-t', str(total / FPS), '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ar', '44100', '-ac', '2', part], stdin=subprocess.PIPE)
            still = None
            for n in range(total):
                t = n / total
                if t < .75: data = frame(s, t, W, H).tobytes()
                else: still = still or frame(s, 1, W, H).tobytes(); data = still
                ff.stdin.write(data)
            ff.stdin.close()
            if ff.wait(): raise RuntimeError('ffmpeg failed')
            parts.append(part); progress(10 + int(85 * (i + 1) / len(scenes)))
        open(f'{tmp}/list', 'w').write(''.join(f"file '{p}'\n" for p in parts))
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', f'{tmp}/list', '-c', 'copy', '-t', str(MAX_SEC), '-movflags', '+faststart', out], check=True)

def rpc(name, token, key, body):
    return requests.post(f"{os.environ['SUPABASE_URL']}/rest/v1/rpc/{name}", json=body, timeout=20,
                         headers={'apikey': key, 'Authorization': 'Bearer ' + token})

def work(job, topic, W, H):
    j = JOBS[job]
    try:
        with GATE:
            scenes = storyboard(topic); j['progress'] = 10
            render(scenes, W, H, f'{OUT}/{job}.mp4', lambda p: j.update(progress=p))
        j.update(progress=100, done=True)
    except Exception as e:
        app.logger.exception(e); j['error'] = 'The video could not be made. It was not counted.'
        key = os.environ['SUPABASE_SERVICE_ROLE_KEY']; rpc('refund_video', key, key, {'job': job})

@app.after_request
def cors(r):
    r.headers['Access-Control-Allow-Origin'] = os.environ['SITE_ORIGIN']
    r.headers['Access-Control-Allow-Headers'] = 'Authorization, Content-Type'
    return r

@app.post('/jobs')
def create():
    b = request.get_json(); token = request.headers.get('Authorization', '')[7:]
    topic = str(b.get('topic', '')).strip()[:4000]
    if not topic: return jsonify(error='Nothing to explain yet.'), 400
    w, h = (min(8000, max(240, int(b.get(k, 720)))) for k in ('width', 'height'))
    s = min(1, 1920 / max(w, h)); W, H = int(w * s) // 2 * 2, int(h * s) // 2 * 2
    r = rpc('claim_video', token, os.environ['SUPABASE_ANON_KEY'], {})  # checks Ultra and the daily 10
    if not r.ok: return jsonify(error=r.json().get('message', 'Sign in again.')), 403
    job = r.json(); JOBS[job] = {'progress': 0}
    threading.Thread(target=work, args=(job, topic, W, H), daemon=True).start()
    return jsonify(id=job)

@app.get('/jobs/<uuid:job>')
def status(job): return jsonify(JOBS.get(str(job), {'error': 'Video not found.'}))

@app.get('/video/<uuid:job>.mp4')
def video(job):
    return send_file(f'{OUT}/{job}.mp4', mimetype='video/mp4', conditional=True,
                     as_attachment='dl' in request.args, download_name='nightowl-video.mp4')
