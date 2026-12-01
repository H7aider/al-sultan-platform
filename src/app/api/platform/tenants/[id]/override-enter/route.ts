import type { NextResponse } from 'next/server';
import { handleEnterTenant } from '../../../_lib/enter-tenant';

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  return handleEnterTenant(req, context);
}
