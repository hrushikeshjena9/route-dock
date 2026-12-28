import Link from "next/link";
import { Button } from "@/components/ui/button";
export default function NotFound() { return <main className="mx-auto max-w-xl px-6 py-20"><h1 className="text-2xl font-semibold">This page does not exist</h1><p className="mb-6 mt-2 text-ink-2">The address may be wrong, or the page has moved.</p><Button asChild variant="primary"><Link href="/">Go to Overview</Link></Button></main>; }
