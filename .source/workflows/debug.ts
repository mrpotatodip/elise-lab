import { defineWorkflow, push } from "@tanstack-source/ci";

export default defineWorkflow("debug", { on: [push({ branches: ["src-ci-debug/**"] })] }).job("look", {
  size: "large",
  egress: ["deb.debian.org"],
  steps: [
    {
      name: "Look",
      run: `set +e
echo "--- who"; id; whoami; echo "HOME=$HOME"; pwd; ls -ld /workspace . 2>&1
echo "--- tools"; for t in useradd adduser runuser su sudo setpriv gosu unshare setsid; do printf "%s: " $t; command -v $t || echo missing; done
echo "--- caps"; grep -E "^Cap(Eff|Bnd)" /proc/self/status
echo "--- unreadable folder as this user"
mkdir -p /tmp/unr/sub && chmod 000 /tmp/unr/sub; ls /tmp/unr/sub >/dev/null 2>&1 && echo "CAN read a mode-000 folder (root-like)" || echo "cannot read it (normal user)"; chmod 755 /tmp/unr/sub
echo "--- signals"
sleep 30 & P=$!; kill -INT $P; sleep 0.3; kill -0 $P 2>/dev/null && echo "INT: still alive" || echo "INT: stopped"
sleep 30 & P=$!; kill -TERM $P; sleep 0.3; kill -0 $P 2>/dev/null && echo "TERM: still alive" || echo "TERM: stopped"
setsid sh -c 'sleep 30 & wait' & G=$!; sleep 0.3; kill -TERM -- -$G 2>/dev/null; sleep 0.3; kill -0 $G 2>/dev/null && echo "group TERM: still alive" || echo "group TERM: stopped"
echo "--- pid 1"; cat /proc/1/comm; ps -o pid,user,comm -e 2>/dev/null | head -8
echo "--- try a normal user"
apt-get update >/dev/null 2>&1; useradd -m ci 2>&1 | tail -1; id ci 2>&1
`,
    },
  ],
});
