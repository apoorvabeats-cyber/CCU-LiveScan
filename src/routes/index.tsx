import { createFileRoute } from "@tanstack/react-router";
import { Workstation } from "@/components/livescan/Workstation";

export const Route = createFileRoute("/")({ component: Home });

function Home() {
  return <Workstation />;
}
