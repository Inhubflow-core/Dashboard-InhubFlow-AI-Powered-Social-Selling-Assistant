"use client";

import { useSidebar } from "@/context/SidebarContext";
import DashboardPresenceTracker from "@/components/bot/DashboardPresenceTracker";
import AppHeader from "@/layout/AppHeader";
import AppSidebar from "@/layout/AppSidebar";
import Backdrop from "@/layout/Backdrop";
import SubscriptionStatusBanner from "@/components/saas/SubscriptionStatusBanner";
import React, { Suspense } from "react";

export default function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { isExpanded, isHovered, isMobileOpen } = useSidebar();

  // Dynamic class for main content margin based on sidebar state
  const mainContentMargin = isMobileOpen
    ? "ml-0"
    : isExpanded || isHovered
    ? "lg:ml-[290px]"
    : "lg:ml-[90px]";

  return (
    <div className="min-h-screen xl:flex bg-[#E9F0F7] dark:bg-gray-900">
      {/* Sidebar and Backdrop */}
      <AppSidebar />
      <Backdrop />
      {/* Main Content Area */}
      <div
        className={`flex-1 min-w-0 transition-all duration-300 ease-in-out ${mainContentMargin} bg-[#E9F0F7] dark:bg-gray-900 min-h-screen flex flex-col`}
      >
        {/* Header */}
        <AppHeader />
        {/* Page Content */}
        <main className="w-full p-4 md:p-6 min-w-0 flex-1 bg-[#E9F0F7] dark:bg-gray-900">
          <SubscriptionStatusBanner />
          {children}
        </main>
        <Suspense fallback={null}>
          <DashboardPresenceTracker />
        </Suspense>
      </div>
    </div>
  );
}
