-- W5 CF-1 (A-53): refunds end in REFUNDED. Additive enum value; no data rewrite.
ALTER TYPE "ReservationStatus" ADD VALUE IF NOT EXISTS 'REFUNDED';
