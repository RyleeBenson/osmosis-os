#!/bin/sh
# Runs a command with no network at all (only itself), as an ordinary user that can never gain a privilege.
set -e
exec unshare --net --ipc --pid --fork --mount --mount-proc --kill-child sh -c '
perl -e '"'"'use Socket; socket(my $s, AF_INET, SOCK_DGRAM, 0) or die $!; my $r = pack("a16 s x14", "lo", 0x1|0x40); ioctl($s, 0x8914, $r) or die "lo: $!"'"'"'
exec setpriv --reuid=1001 --regid=1001 --clear-groups --no-new-privs --bounding-set=-all --inh-caps=-all env -i PATH=/usr/local/bin:/usr/bin:/bin HOME=/work/out LANG=C.UTF-8 "$@"' jail "$@"
