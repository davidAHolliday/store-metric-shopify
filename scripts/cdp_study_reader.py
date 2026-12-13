"""CDP client: read the study post, extract the survey link."""
import json, socket, base64, struct, sys, time

HOST, PORT = '127.0.0.1', 9222

def get_targets():
    return json.loads(urllib_read('http://localhost:9222/json'))

def urllib_read(url):
    import urllib.request
    return urllib.request.urlopen(url, timeout=5).read()

def ws_connect(ws_url):
    # Minimal WS client (RFC6455, no-mask client frames)
    import base64, hashlib, os
    from urllib.parse import urlparse
    p = urlparse(ws_url)
    sock = socket.create_connection((p.hostname, p.port or 80), timeout=10)
    key = base64.b64encode(os.urandom(16)).decode()
    handshake = (
        f"GET {p.path} HTTP/1.1\r\n"
        f"Host: {p.hostname}:{p.port}\r\n"
        "Upgrade: websocket\r\nConnection: Upgrade\r\n"
        f"Sec-WebSocket-Key: {key}\r\n"
        "Sec-WebSocket-Version: 13\r\n\r\n"
    ).encode()
    sock.send(handshake)
    # read until \r\n\r\n
    buf = b""
    while b"\r\n\r\n" not in buf:
        buf += sock.recv(1024)
    return sock

def ws_send(sock, payload: str):
    data = payload.encode()
    header = bytearray([0x81])
    n = len(data)
    if n < 126:
        header.append(0x80 | n)
    elif n < 65536:
        header.append(0x80 | 126)
        header += struct.pack(">H", n)
    else:
        header.append(0x80 | 127)
        header += struct.pack(">Q", n)
    sock.send(bytes(header) + data)

def ws_recv(sock, timeout=8):
    sock.settimeout(timeout)
    def read_exact(n):
        buf = b""
        while len(buf) < n:
            chunk = sock.recv(n - len(buf))
            if not chunk:
                return buf
            buf += chunk
        return buf
    b1, b2 = read_exact(2)
    ln = b2 & 0x7F
    if ln == 126:
        ln = struct.unpack(">H", read_exact(2))[0]
    elif ln == 127:
        ln = struct.unpack(">Q", read_exact(8))[0]
    if b2 & 0x80:  # masked (server shouldn't, but tolerate)
        mask = read_exact(4)
        data = read_exact(ln)
        data = bytes(b ^ mask[i % 4] for i, b in enumerate(data))
    else:
        data = read_exact(ln)
    return json.loads(data.decode())

def cdp_eval(sock_ws, expr, msg_id=1):
    ws_send(sock_ws, json.dumps({"id": msg_id, "method": "Runtime.evaluate",
                                 "params": {"expression": expr, "returnByValue": True,
                                            "awaitPromise": True}}))
    while True:
        m = ws_recv(sock_ws)
        if m.get("id") == msg_id:
            return m.get("result", {}).get("result", {}).get("value")

if __name__ == "__main__":
    targets = json.loads(urllib_read("http://localhost:9222/json"))
    tgt = next(t for t in targets if "reddit" in t.get("url", "") and t.get("type") == "page")
    ws = ws_connect(tgt["webSocketDebuggerUrl"])
    # scroll to load, then harvest external links + post body
    time.sleep(3)
    body = cdp_eval(ws, "document.body.innerText.slice(0, 3000)")
    print("=== POST BODY ===")
    print(body[:2200])
    links = cdp_eval(ws, "Array.from(document.querySelectorAll('a')).map(a=>a.href).filter(h=>!h.includes('reddit.com')&&!h.includes('redd.it'))")
    print("=== EXTERNAL LINKS ===")
    for l in (links or [])[:12]:
        print(" ", l)
