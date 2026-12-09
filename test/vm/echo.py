"""The VM tests' stand-in for a "what is my IP" site: answers every GET with
the address the request came from, so a test can tell whether it came through
the VPN tunnel (the router's address in it) or straight from the router's WAN.
"""
import http.server
import socket
import socketserver


class Echo(http.server.BaseHTTPRequestHandler):
    def do_GET(self) -> None:
        # One socket for both families: IPv4 callers arrive as ::ffff:a.b.c.d.
        addr = self.client_address[0].removeprefix('::ffff:')
        body = (addr + '\n').encode()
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
    address_family = socket.AF_INET6

    def server_bind(self) -> None:
        self.socket.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 0)
        super().server_bind()


Server(('::', 8000), Echo).serve_forever()
