"use client";
import { Button } from "@/components/ui/button";
export default function ErrorPage({ reset }: { error: Error; reset: () => void }) { return <main className="mx-auto max-w-xl px-6 py-20"><h1 className="text-2xl font-semibold">This page stopped working</h1><p className="mb-6 mt-2 text-ink-2">Nothing was lost on the server. Load the page again. If it keeps happening, the browser console has the details.</p><Button variant="primary" onClick={reset}>Load again</Button></main>; }
