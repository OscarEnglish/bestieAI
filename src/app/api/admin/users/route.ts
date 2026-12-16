import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedAppUser } from "@/lib/supabase/server";
import { prisma } from "@/lib/db/client";

/**
 * Admin-only paginated list of all users (no private chat content).
 */
export async function GET(req: NextRequest) {
  try {
    const authUser = await getAuthenticatedAppUser();
    if (!authUser) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const adminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
    if (!adminEmail || authUser.email?.toLowerCase() !== adminEmail) {
      return NextResponse.json({ error: "Forbidden: Admin access only" }, { status: 403 });
    }

    const searchParams = req.nextUrl.searchParams;
    const page = Math.max(1, Number(searchParams.get("page") || 1) || 1);
    const pageSize = Math.max(5, Math.min(50, Number(searchParams.get("pageSize") || 20) || 20));
    const search = (searchParams.get("search") || "").trim();

    const where = search
      ? {
          OR: [
            { email: { contains: search, mode: "insensitive" as const } },
            { username: { contains: search, mode: "insensitive" as const } },
            { name: { contains: search, mode: "insensitive" as const } },
          ],
        }
      : {};

    const [totalUsers, users] = await Promise.all([
      prisma.user.count({ where }),
      prisma.user.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          email: true,
          username: true,
          name: true,
          createdAt: true,
          _count: {
            select: {
              messages: true,
              memories: true,
            },
          },
        },
      }),
    ]);

    return NextResponse.json({
      users,
      totalUsers,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(totalUsers / pageSize)),
    });
  } catch (error: any) {
    console.error("Error in /api/admin/users GET:", error);
    return NextResponse.json(
      { error: "Failed to load users list" },
      { status: 500 }
    );
  }
}
