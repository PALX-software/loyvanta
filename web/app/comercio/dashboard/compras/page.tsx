"use client";

import { useState } from "react";
import { apiFetch, RETAILER_TOKEN_KEY } from "../../../lib/api";

interface AwardResult {
  member: { name: string; memberCode: string; tier: string };
  pointsEarned: number;
  totalPoints: number;
  tier: string;
}

const MAX_AMOUNT = 100000;

export default function RegistrarCompraPage() {
  const [memberCode, setMemberCode] = useState("");
  const [amount, setAmount] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AwardResult | null>(null);

  async function registerPurchase(e: React.FormEvent) {
    e.preventDefault();
    const amountSpent = Number(amount);
    if (!Number.isFinite(amountSpent) || amountSpent <= 0 || amountSpent > MAX_AMOUNT) {
      setError(`Ingresa un monto mayor a 0 y hasta $${MAX_AMOUNT.toLocaleString("es-MX")}.`);
      return;
    }

    setSubmitting(true);
    setError(null);
    setResult(null);
    try {
      const res = await apiFetch<AwardResult>("/retailer/points/award", RETAILER_TOKEN_KEY, {
        method: "POST",
        body: JSON.stringify({ memberCode: memberCode.trim(), amountSpent }),
      });
      setResult(res);
      setMemberCode("");
      setAmount("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo registrar la compra.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="mx-auto max-w-3xl px-8 py-10">
      <div>
        <h1 className="text-xl font-bold uppercase tracking-wide">Registrar compra</h1>
        <p className="mt-1 text-sm text-black/50">
          Pide al cliente su código de miembro (aparece bajo su QR en la app) e ingresa el monto del ticket. Los puntos se
          calculan con la tasa de tu tienda.
        </p>
      </div>

      <form onSubmit={registerPurchase} className="mt-6 grid gap-4 rounded-2xl bg-white p-6 shadow-sm sm:grid-cols-2">
        <Input label="Código de miembro" placeholder="EV-1234-ABC" value={memberCode} onChange={setMemberCode} required />
        <Input
          label="Monto de la compra ($)"
          type="number"
          step="0.01"
          min="0.01"
          max={String(MAX_AMOUNT)}
          value={amount}
          onChange={setAmount}
          required
        />
        <div className="sm:col-span-2">
          <button
            type="submit"
            disabled={submitting}
            className="rounded-lg bg-black px-6 py-2.5 text-xs font-bold tracking-wide text-white hover:bg-black/80 disabled:opacity-50"
          >
            {submitting ? "Registrando..." : "Registrar compra"}
          </button>
        </div>
      </form>

      {error && (
        <p role="alert" className="mt-4 rounded-lg bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">
          {error}
        </p>
      )}

      {result && (
        <div role="status" className="mt-6 rounded-2xl bg-white p-6 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-wide text-black/40">Compra registrada</p>
          <p className="mt-2 text-3xl font-black">+{result.pointsEarned.toLocaleString("es-MX")} pts</p>
          <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-3">
            <div>
              <dt className="text-xs font-semibold uppercase tracking-wide text-black/40">Miembro</dt>
              <dd className="mt-1 font-semibold">{result.member.name}</dd>
              <dd className="text-xs text-black/50">{result.member.memberCode}</dd>
            </div>
            <div>
              <dt className="text-xs font-semibold uppercase tracking-wide text-black/40">Saldo total</dt>
              <dd className="mt-1 font-semibold">{result.totalPoints.toLocaleString("es-MX")} pts</dd>
            </div>
            <div>
              <dt className="text-xs font-semibold uppercase tracking-wide text-black/40">Nivel</dt>
              <dd className="mt-1">
                <span className="rounded-full bg-mp-gold/20 px-2.5 py-1 text-[11px] font-bold text-mp-gold-dark">
                  {result.tier}
                </span>
              </dd>
            </div>
          </dl>
        </div>
      )}
    </div>
  );
}

function Input({
  label,
  value,
  onChange,
  type = "text",
  required,
  placeholder,
  step,
  min,
  max,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  required?: boolean;
  placeholder?: string;
  step?: string;
  min?: string;
  max?: string;
}) {
  return (
    <label className="block text-sm">
      <span className="text-xs font-semibold uppercase tracking-wide text-black/50">{label}</span>
      <input
        type={type}
        value={value}
        required={required}
        placeholder={placeholder}
        step={step}
        min={min}
        max={max}
        onChange={(e) => onChange(e.target.value)}
        className="mt-1.5 w-full rounded-lg border border-black/10 bg-white px-3 py-2 text-sm outline-none focus:border-black"
      />
    </label>
  );
}
