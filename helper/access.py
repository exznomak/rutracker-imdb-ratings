"""Who may use the server: allowed networks and Host names. Standard library only."""
import ipaddress

LOCAL_SUFFIXES = (".local", ".lan", ".home.arpa", ".localhost")

SECURITY_HEADERS = {"Content-Security-Policy": "default-src 'self'; frame-ancestors 'none'; base-uri 'none'",
                    "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer",
                    "X-Frame-Options": "DENY"}

def parse_nets(text):
    return [ipaddress.ip_network(n.strip(), strict=False) for n in text.split(",") if n.strip()]


def client_allowed(ip, nets):
    try:
        addr = ipaddress.ip_address((ip or "").split("%", 1)[0])
    except ValueError:
        return False
    if addr.version == 6 and addr.ipv4_mapped:
        addr = addr.ipv4_mapped
    return any(addr in n for n in nets)


def host_allowed(host):
    """The Host header must name this box by a LAN IP or a local name. Stops DNS-rebinding pages
    (a public domain pointed at this server) from reading or driving a page through a LAN browser."""
    if not host:
        return False
    name = host.strip().lower()
    if name.startswith("["):
        name = name[1:].split("]", 1)[0]
    elif name.count(":") == 1:
        name = name.split(":", 1)[0]
    try:
        addr = ipaddress.ip_address(name)
        return addr.is_private or addr.is_loopback
    except ValueError:
        pass
    name = name.rstrip(".")
    return bool(name) and ("." not in name or name.endswith(LOCAL_SUFFIXES))
