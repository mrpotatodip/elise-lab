import { defineWorkflow, push } from "@tanstack-source/ci";

export default defineWorkflow("debug", { on: [push({ branches: ["src-ci-debug/**"] })] }).job("look", {
  egress: [
    "static.rust-lang.org",
    "index.crates.io",
    "static.crates.io",
    "deb.debian.org",
    "archive.ubuntu.com",
    "github.com",
  ],
  steps: [
    {
      name: "Look",
      run: `set +e; cat /etc/os-release | head -3
echo "--- tools"; which cargo rustup rustc gcc cc pkg-config sudo 2>&1
echo "--- dbus"; dpkg -l | grep -i dbus | head -5; pkg-config --modversion dbus-1 2>&1
echo "--- cert env"; env | grep -iE 'ssl|cert|ca_|proxy' | sed 's/=.*/=<set>/'
echo "--- apt sources"; cat /etc/apt/sources.list.d/* 2>/dev/null | head -8
echo "--- nproc/mem"; nproc; free -m | head -2
echo "--- curl rustup"; curl -sSf -o /dev/null -w "%{http_code}\\n" https://static.rust-lang.org/dist/channel-rust-stable.toml
echo "--- apt try"; (apt-get update 2>&1 | tail -3)
`,
    },
  ],
});
