import Link from "next/link";
import ChatPanel from "./chat-panel";

export default function ChatPage() {
  return <main className="genie">
    <header className="genie-heading"><h1>Twiggy Genie</h1><Link href="/">Dining profile</Link></header>
    <ChatPanel />
  </main>;
}
