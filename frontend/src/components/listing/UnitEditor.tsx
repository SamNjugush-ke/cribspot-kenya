'use client';

import { useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { bedroomsForType, UNIT_TYPE_OPTIONS, unitErrors } from "@/lib/listingRules";

type Unit = {
  id?: string;
  bedrooms: number;
  bathrooms: number;
  rent: number;
  available: number;
  type: string;
};

/** `errors`: server rule failures keyed `unit:<index>:<field>` (see lib/listingRules.ts serverProblems). */
export default function UnitEditor({
  value,
  onChange,
  errors,
}: {
  value: Unit[];
  onChange: (v: Unit[]) => void;
  errors?: Record<string, string> | null;
}) {
  const [units, setUnits] = useState<Unit[]>(value || []);

  const update = (idx: number, patch: Partial<Unit>) => {
    const next = units.map((u, i) =>
      i === idx ? { ...u, ...patch } : u
    );
    setUnits(next);
    onChange(next);
  };

  const add = () => {
    const next = [
      ...units,
      {
        bedrooms: 1,
        bathrooms: 1,
        rent: 0,
        available: 1,
        type: "Apartment",
      },
    ];
    setUnits(next);
    onChange(next);
  };

  const remove = (idx: number) => {
    const next = units.filter((_, i) => i !== idx);
    setUnits(next);
    onChange(next);
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h4 className="font-semibold">Units</h4>
        <button
          type="button"
          onClick={add}
          className="text-brand-blue text-sm"
        >
          + Add unit
        </button>
      </div>

      {units.length === 0 && (
        <p className="text-sm text-gray-600">
          No units yet. Click “Add unit”.
        </p>
      )}

      {units.map((u, idx) => {
        const local = unitErrors(u);
        const err = (f: "type" | "bedrooms" | "bathrooms" | "rent") => errors?.[`unit:${idx}:${f}`] || local[f];
        const errId = (f: string) => `unit-${idx}-${f}-error`;
        const FieldError = ({ f }: { f: "type" | "bedrooms" | "bathrooms" | "rent" }) =>
          err(f) ? (
            <p id={errId(f)} className="mt-1 text-xs text-red-700">
              {err(f)}
            </p>
          ) : null;
        const known = UNIT_TYPE_OPTIONS.includes(u.type);
        return (
        <div
          key={idx}
          className="grid grid-cols-2 md:grid-cols-6 gap-2 border rounded-lg p-3"
        >
          <div>
            <Label htmlFor={`unit-${idx}-type`}>Type</Label>
            <Select
              value={known ? u.type : undefined}
              onValueChange={(val) => update(idx, { type: val, bedrooms: bedroomsForType(val, u.bedrooms) })}
            >
              <SelectTrigger id={`unit-${idx}-type`} aria-invalid={!!err("type")} aria-describedby={err("type") ? errId("type") : undefined}>
                <SelectValue placeholder="Select type" />
              </SelectTrigger>
              <SelectContent>
                {UNIT_TYPE_OPTIONS.map((t) => (
                  <SelectItem key={t} value={t}>
                    {t}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FieldError f="type" />
          </div>

          <div>
            <Label htmlFor={`unit-${idx}-bedrooms`}>Bedrooms</Label>
            <Input
              id={`unit-${idx}-bedrooms`}
              type="number"
              min={0}
              value={u.bedrooms}
              aria-invalid={!!err("bedrooms")}
              aria-describedby={err("bedrooms") ? errId("bedrooms") : undefined}
              onChange={(e) =>
                update(idx, { bedrooms: Number(e.target.value) })
              }
            />
            <FieldError f="bedrooms" />
          </div>

          <div>
            <Label htmlFor={`unit-${idx}-bathrooms`}>Bathrooms</Label>
            <Input
              id={`unit-${idx}-bathrooms`}
              type="number"
              min={0}
              value={u.bathrooms}
              aria-invalid={!!err("bathrooms")}
              aria-describedby={err("bathrooms") ? errId("bathrooms") : undefined}
              onChange={(e) =>
                update(idx, { bathrooms: Number(e.target.value) })
              }
            />
            <FieldError f="bathrooms" />
          </div>

          <div>
            <Label htmlFor={`unit-${idx}-rent`}>Rent (KES)</Label>
            <Input
              id={`unit-${idx}-rent`}
              type="number"
              min={0}
              value={u.rent}
              aria-invalid={!!err("rent")}
              aria-describedby={err("rent") ? errId("rent") : undefined}
              onChange={(e) =>
                update(idx, { rent: Number(e.target.value) })
              }
            />
            <FieldError f="rent" />
          </div>

          <div>
            <Label htmlFor={`unit-${idx}-available`}>Available</Label>
            <Input
              id={`unit-${idx}-available`}
              type="number"
              min={0}
              value={u.available}
              onChange={(e) =>
                update(idx, { available: Number(e.target.value) })
              }
            />
          </div>

          <div className="flex items-end">
            <button
              type="button"
              onClick={() => remove(idx)}
              className="text-red-600 text-sm"
            >
              Remove
            </button>
          </div>
        </div>
        );
      })}
    </div>
  );
}