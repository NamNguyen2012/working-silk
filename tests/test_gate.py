import unittest
import ipaddress
import io
import json
from unittest.mock import MagicMock, patch
import gate_server
from gate_server import (
    GateHandler,
    parse_allowed,
)

class TestGateServer(unittest.TestCase):
    def test_ip_cleaning_and_matching(self):
        handler = MagicMock()
        handler.client_address = ('127.0.0.1', 12345)
        
        handler.headers = {'X-Forwarded-For': '86.146.93.91:54321'}
        self.assertEqual(GateHandler._client_ip(handler), '86.146.93.91')
        
        handler.headers = {'X-Forwarded-For': '86.146.93.91:54321, 10.0.0.1:1234'}
        self.assertEqual(GateHandler._client_ip(handler), '86.146.93.91')
        
        handler.headers = {'X-Client-IP': '86.146.93.91:8080', 'X-Forwarded-For': '1.2.3.4'}
        self.assertEqual(GateHandler._client_ip(handler), '86.146.93.91')

        handler.headers = {'X-Forwarded-For': '[2001:db8::1]:8080'}
        self.assertEqual(GateHandler._client_ip(handler), '2001:db8::1')

    def test_allowed_networks(self):
        ips, nets = parse_allowed('86.146.93.91, 192.168.1.0/24, 2001:db8::/32')
        self.assertIn(ipaddress.ip_address('86.146.93.91'), ips)
        self.assertTrue(any(ipaddress.ip_address('192.168.1.42') in n for n in nets))
        self.assertTrue(any(ipaddress.ip_address('2001:db8::cafe') in n for n in nets))
        self.assertNotIn(ipaddress.ip_address('86.146.93.92'), ips)

    def test_auto_seed_cookie_on_allowed_ip(self):
        handler = MagicMock()
        handler.path = '/'
        handler.headers = {'X-Forwarded-For': '86.146.93.91'}
        handler.client_address = ('127.0.0.1', 12345)
        handler._should_set_cookie = False
        handler._client_ip.return_value = '86.146.93.91'

        with patch.object(gate_server, 'ALLOWED_IPS', {ipaddress.ip_address('86.146.93.91')}), \
             patch.object(gate_server, 'ALLOWED_NETS', []), \
             patch.object(gate_server, 'ALLOWED_RAW', '86.146.93.91'), \
             patch.object(gate_server, 'GATE_ENABLED', True), \
             patch.object(gate_server, 'GATE_POLICY', 'either'):
            
            allowed = GateHandler._gate_check(handler)
            self.assertTrue(allowed)
            self.assertTrue(handler._should_set_cookie)

    def test_post_unlock_valid_token(self):
        handler = MagicMock()
        handler.path = '/__gate_unlock'
        body_bytes = b'{"token": "test-secret"}'
        handler.headers = {'Content-Length': str(len(body_bytes))}
        handler.rfile = io.BytesIO(body_bytes)
        handler.wfile = io.BytesIO()

        with patch.object(gate_server, 'GATE_ENABLED', True), \
             patch.object(gate_server, 'GATE_TOKEN', 'test-secret'), \
             patch.object(gate_server, 'GATE_COOKIE_VALUE', 'test-secret'), \
             patch.object(gate_server, 'GATE_POLICY', 'either'):
            
            GateHandler.do_POST(handler)
            handler.send_response.assert_called_with(200)
            cookie_headers = [call[0][1] for call in handler.send_header.call_args_list if call[0][0] == 'Set-Cookie']
            self.assertTrue(len(cookie_headers) > 0)
            self.assertIn('Max-Age=315360000', cookie_headers[0])
            self.assertIn('__gate=test-secret', cookie_headers[0])
            self.assertEqual(json.loads(handler.wfile.getvalue().decode('utf-8')), {'ok': True})

    def test_post_unlock_invalid_token(self):
        handler = MagicMock()
        handler.path = '/__gate_unlock'
        body_bytes = b'{"token": "wrong-secret"}'
        handler.headers = {'Content-Length': str(len(body_bytes))}
        handler.rfile = io.BytesIO(body_bytes)

        with patch.object(gate_server, 'GATE_ENABLED', True), \
             patch.object(gate_server, 'GATE_TOKEN', 'test-secret'), \
             patch.object(gate_server, 'GATE_POLICY', 'either'):
            
            GateHandler.do_POST(handler)
            handler._send_not_found.assert_called_once()

if __name__ == '__main__':
    unittest.main()
