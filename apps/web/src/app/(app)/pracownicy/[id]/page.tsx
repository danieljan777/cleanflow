import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { apiServerFetch } from "@/lib/api-server";
import { requireSession } from "@/lib/session";
import { EmployeeDetail, type EmployeeDetailData } from "./employee-detail";

async function loadEmployee(id: string): Promise<EmployeeDetailData | null> {
  const res = await apiServerFetch(`/employees/${id}`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`GET /employees/${id}: ${String(res.status)}`);
  return (await res.json()) as EmployeeDetailData;
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const employee = await loadEmployee(id);
  return { title: employee?.fullName ?? "Pracownik" };
}

export default async function EmployeePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await requireSession();
  const employee = await loadEmployee(id);
  if (!employee) notFound();
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-10">
      <h1 className="text-2xl font-bold">{employee.fullName}</h1>
      <EmployeeDetail key={employee.id} employee={employee} />
    </div>
  );
}
