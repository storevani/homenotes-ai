//! Match the deployed TRUST_PROXY=1 / exact-address / network settings.
//! Walk the forwarded chain from the socket, stopping at the first untrusted hop.
use super::*;
use ipnet::IpNet;
use std::net::IpAddr;
fn trusted(peer: IpAddr, policy: &str) -> bool {
    policy.split(',').map(str::trim).any(|name| {
        let ip = peer.to_canonical();
        match name {
            "loopback" => ip.is_loopback(),
            "linklocal" => match ip {
                IpAddr::V4(v) => v.is_link_local(),
                IpAddr::V6(v) => v.is_unicast_link_local(),
            },
            "uniquelocal" => match ip {
                IpAddr::V4(v) => v.is_private(),
                IpAddr::V6(v) => v.is_unique_local(),
            },
            _ => {
                name.parse::<IpAddr>().is_ok_and(|v| v.to_canonical() == ip)
                    || name.parse::<IpNet>().is_ok_and(|net| net.contains(&ip))
            }
        }
    })
}
pub fn forwarded(peer: IpAddr, h: &mut HeaderMap, policy: &str) -> IpAddr {
    if policy != "1" && !trusted(peer, policy) {
        h.remove("x-forwarded-proto");
        return peer;
    }
    let mut selected = peer;
    if let Some(chain) = h.get("x-forwarded-for").and_then(|v| v.to_str().ok()) {
        for addr in chain.split(',').rev() {
            let Ok(ip) = addr.trim().parse::<IpAddr>() else {
                break;
            };
            selected = ip;
            if policy == "1" || !trusted(ip, policy) {
                break;
            }
        }
    }
    selected
}
#[test]
fn respects_the_configured_peer_and_hop_count() {
    let mut h = HeaderMap::new();
    h.insert(
        "x-forwarded-for",
        HeaderValue::from_static("192.0.2.7, 10.1.1.4"),
    );
    h.insert("x-forwarded-proto", HeaderValue::from_static("https"));
    let peer = "10.1.1.2".parse().unwrap();
    assert_eq!(forwarded(peer, &mut h, "1").to_string(), "10.1.1.4");
    assert_eq!(
        forwarded(peer, &mut h, "10.1.1.0/24").to_string(),
        "192.0.2.7"
    );
    assert_eq!(forwarded(peer, &mut h, "127.0.0.1"), peer);
    assert!(!h.contains_key("x-forwarded-proto"));
}
