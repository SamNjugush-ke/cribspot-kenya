"use client";

// D-34 (T-044): confirmation page for the newsletter and listing alerts. The action runs only when the
// visitor presses the button, so mail scanners that open links never change anything.
import { Suspense, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { apiPost } from "@/lib/api";

const LABEL: Record<string, string> = { newsletter: "the CribSpot newsletter", alert: "your listing alert" };

function Inner() {
  const params = useSearchParams();
  const type = params.get("type") === "alert" ? "alert" : "newsletter";
  const token = params.get("token") || "";
  const [state, setState] = useState<"idle" | "busy" | "done" | "error">("idle");
  const [message, setMessage] = useState("");

  async function run() {
    setState("busy");
    const res = await apiPost<{ message?: string }>(`/${type === "alert" ? "alerts" : "newsletter"}/confirm`, { token });
    const text = (res.data as { message?: string } | null)?.message || "";
    setMessage(text || (res.ok ? "Done." : "This link is invalid or has expired."));
    setState(res.ok ? "done" : "error");
  }

  return (
    <div className="mx-auto max-w-lg px-4 py-16">
      <h1 className="text-2xl font-bold">Confirm your subscription</h1>
      {!token ? (
        <p className="mt-4 text-gray-700">This link is incomplete. Please use the link from your email.</p>
      ) : state === "done" || state === "error" ? (
        <p role={state === "error" ? "alert" : "status"} className={`mt-4 ${state === "error" ? "text-red-700" : "text-green-800"}`}>
          {message}
        </p>
      ) : (
        <>
          <p className="mt-4 text-gray-700">Press the button to confirm {LABEL[type]}.</p>
          <button
            type="button"
            onClick={run}
            disabled={state === "busy"}
            className="mt-6 rounded-lg bg-brand-blue px-5 py-2.5 font-medium text-white disabled:opacity-60"
          >
            {state === "busy" ? "Please wait…" : "Confirm"}
          </button>
        </>
      )}
      <p className="mt-8">
        <Link href="/" className="text-brand-blue underline">
          Back to CribSpot
        </Link>
      </p>
    </div>
  );
}

export default function Page() {
  return (
    <Suspense fallback={null}>
      <Inner />
    </Suspense>
  );
}
