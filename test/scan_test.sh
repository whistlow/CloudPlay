#!/bin/bash
# SPDX-License-Identifier: LicenseRef-AGPL-3.0-only-OpenSSL
# Looks for a stand-in PS5 on a private virtual network (Linux, root).
set -e
CLI=$1; cd "$(dirname "$0")"
ip netns add rp5ps; ip netns add rp5ph
trap 'kill $P 2>/dev/null; ip netns del rp5ps; ip netns del rp5ph' EXIT
ip link add v0 netns rp5ps type veth peer name v1 netns rp5ph
ip -n rp5ps addr add 192.168.50.214/24 brd + dev v0; ip -n rp5ps link set v0 up
ip -n rp5ph addr add 192.168.50.30/24 brd + dev v1; ip -n rp5ph link set v1 up
ip -n rp5ps addr add 192.168.50.215/24 brd + dev v0 # a second address, which must not make a second console
ip netns exec rp5ps python3 fake_ps5.py & P=$!
sleep 1
echo "with broadcast:"; ip netns exec rp5ph "$CLI" scan 1500
# iOS does not let an app broadcast; the console must be found without
ip netns exec rp5ph iptables -A OUTPUT -d 255.255.255.255 -j DROP 2>/dev/null && ip netns exec rp5ph iptables -A OUTPUT -d 192.168.50.255 -j DROP && echo "broadcast blocked:" && ip netns exec rp5ph "$CLI" scan 1500
