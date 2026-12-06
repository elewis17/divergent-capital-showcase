import { Button } from "@/components/ui/button";

export function DirectoryHomeLink() {
  return (
    <Button asChild variant="outline" className="h-11 shrink-0 border-current bg-transparent px-3 text-current">
      <a href="https://divergentcapitalllc.com/alfred/" aria-label="Home to the Alfred directory">Home</a>
    </Button>
  );
}
