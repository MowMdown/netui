"""The VM tests' stand-in for a "what is my IP" site: answers every GET with
the address the request came from, so a test can tell whether it came through
the VPN tunnel (the router's address in it) or straight from the router's WAN.
"""
import http.server
import socketserver


class Echo(http.server.BaseHTTPRequestHandler):
    def do_GET(self) -> None:
        body = (self.client_address[0] + '\n').encode()
        self.send_response(200)
        self.send_header('Content-Type', 'text/plain')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args: object) -> None:
        pass


class Server(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = True


Server(('0.0.0.0', 8000), Echo).serve_forever()
