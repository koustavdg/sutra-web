"""Serve _site for the browser tests: python3 tests/serve.py PORT

Same as `python3 -m http.server`, but with a longer connection queue. The default of 5 refuses connections
when several test browsers load pages at once, which failed about 1 test in 100.
"""
import functools
import http.server
import sys

http.server.ThreadingHTTPServer.request_queue_size = 128
handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory='_site')
http.server.ThreadingHTTPServer(('127.0.0.1', int(sys.argv[1])), handler).serve_forever()
