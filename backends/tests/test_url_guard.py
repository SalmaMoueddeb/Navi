"""
The server must not be usable as a proxy into its own network.

`/api/v1/web/analyze` fetches a client-supplied URL server-side. Being signed in
is not a mitigation: signing up is free and the attacker IS the caller.
"""

import os
import sys

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from url_guard import UnsafeUrl, assert_fetchable  # noqa: E402


@pytest.mark.parametrize(
    "url",
    [
        "http://169.254.169.254/latest/meta-data/",  # cloud metadata: hands out credentials
        "http://127.0.0.1:8000/api/v1/profile/me",   # the backend's own private routes
        "http://localhost/admin",
        "http://10.0.0.5/",                          # RFC1918
        "http://192.168.1.117:8000/",                # the dev machine
        "http://172.16.0.1/",
        "http://[::1]/",
        "http://0.0.0.0/",
    ],
)
def test_private_and_loopback_targets_are_refused(url):
    with pytest.raises(UnsafeUrl):
        assert_fetchable(url)


@pytest.mark.parametrize(
    "url",
    [
        "file:///etc/passwd",       # not a network fetch at all
        "gopher://example.com/",
        "ftp://example.com/",
        "javascript:alert(1)",
        "",
        "not-a-url",
        "http://",
    ],
)
def test_non_http_schemes_and_junk_are_refused(url):
    with pytest.raises(UnsafeUrl):
        assert_fetchable(url)


def test_a_name_resolving_to_loopback_is_refused(monkeypatch):
    """
    Checking the hostname string is not enough: `evil.com` can hold an A record
    pointing at 127.0.0.1. The resolved address is what matters.
    """
    monkeypatch.setattr("url_guard.resolved_ips", lambda hostname: ["127.0.0.1"])
    with pytest.raises(UnsafeUrl):
        assert_fetchable("https://totally-legitimate.example.com/")


def test_every_resolved_address_must_be_public(monkeypatch):
    """
    One public and one private record must fail. Otherwise the outcome depends
    on resolver ordering, which is not a security property.
    """
    monkeypatch.setattr("url_guard.resolved_ips", lambda hostname: ["93.184.216.34", "10.1.2.3"])
    with pytest.raises(UnsafeUrl):
        assert_fetchable("https://mixed.example.com/")


def test_a_public_url_is_allowed(monkeypatch):
    monkeypatch.setattr("url_guard.resolved_ips", lambda hostname: ["93.184.216.34"])
    assert assert_fetchable("https://www.sncf-connect.com/  ".strip()) == "https://www.sncf-connect.com/"


def test_unresolvable_host_is_refused(monkeypatch):
    def boom(hostname):
        raise UnsafeUrl("nope")

    monkeypatch.setattr("url_guard.resolved_ips", boom)
    with pytest.raises(UnsafeUrl):
        assert_fetchable("https://does-not-exist.invalid/")
