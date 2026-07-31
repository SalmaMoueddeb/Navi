"""
Deciding whether the server is allowed to fetch a URL.

WHY THIS IS NEEDED. `/api/v1/web/analyze` takes a URL from the client and has
the server fetch it. Without a check, an authenticated user can point it at
anything the SERVER can reach but they cannot — the cloud metadata endpoint at
169.254.169.254 (which on most providers hands out credentials to whoever
asks), a database admin panel on the private subnet, or localhost. That the
caller must be signed in does not help: signing up is free, and the attacker is
the caller.

WHAT IS CHECKED. The scheme, and then every IP the hostname actually resolves
to. Checking the hostname string is not enough — `evil.com` can have an A
record pointing at 127.0.0.1, and an allowlist of "looks external" names would
happily pass it.

WHAT REMAINS. This validates the URL you hand it; it cannot see a redirect the
scraper follows afterwards, and a name re-resolved between this check and the
fetch could point somewhere else (a DNS-rebinding race). Closing both properly
means constraining the fetcher itself — blocking redirects, or running it with
no route to the private network. `assert_fetchable` is the cheap layer, not the
whole answer, and the deployment notes say so.
"""

import ipaddress
import socket
from urllib.parse import urlparse

ALLOWED_SCHEMES = {"http", "https"}


class UnsafeUrl(ValueError):
    """The URL is syntactically fine but must not be fetched from the server."""


def _is_forbidden(ip: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    return (
        ip.is_private          # RFC1918, and fc00::/7
        or ip.is_loopback      # 127.0.0.0/8, ::1
        or ip.is_link_local    # 169.254.0.0/16 — the cloud metadata range
        or ip.is_reserved
        or ip.is_multicast
        or ip.is_unspecified
    )


def resolved_ips(hostname: str) -> list[str]:
    try:
        infos = socket.getaddrinfo(hostname, None)
    except socket.gaierror as exc:
        raise UnsafeUrl(f"Could not resolve {hostname}: {exc}")
    return sorted({info[4][0] for info in infos})


def assert_fetchable(raw_url: str) -> str:
    """
    Return the URL if the server may fetch it, or raise UnsafeUrl.

    Every resolved address must be public — not merely the first. A hostname
    with both a public and a loopback A record would otherwise pass or fail
    depending on resolver ordering, which is not a security property.
    """
    parsed = urlparse((raw_url or "").strip())

    if parsed.scheme.lower() not in ALLOWED_SCHEMES:
        raise UnsafeUrl(f"Only http and https are allowed, got '{parsed.scheme or 'none'}'")

    hostname = parsed.hostname
    if not hostname:
        raise UnsafeUrl("URL has no host")

    for address in resolved_ips(hostname):
        try:
            ip = ipaddress.ip_address(address)
        except ValueError:
            raise UnsafeUrl(f"Unparseable address for {hostname}: {address}")
        if _is_forbidden(ip):
            raise UnsafeUrl(
                f"{hostname} resolves to {address}, which is not a public address"
            )

    return raw_url.strip()
