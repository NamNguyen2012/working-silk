import unittest
import ipaddress
from unittest.mock import MagicMock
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

if __name__ == '__main__':
    unittest.main()
