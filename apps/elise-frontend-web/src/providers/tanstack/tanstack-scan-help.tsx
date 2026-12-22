export function TanstackScanHelp() {
  return (
    <div className="grid gap-2 text-sm leading-relaxed text-muted-foreground">
      <p>
        A TanStack Source audit runs on one of your Runners, which clones the repository with your own git login. Elise
        keeps no token.
      </p>
      <p>
        Sign git in once on that computer: run <code className="font-mono text-xs">src auth login --web</code>, then{" "}
        <code className="font-mono text-xs">src auth setup-git</code>.
      </p>
    </div>
  );
}
