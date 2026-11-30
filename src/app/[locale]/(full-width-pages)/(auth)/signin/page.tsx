import SignInForm from "@/components/auth/SignInForm";
import { Metadata } from "next";
import { Suspense } from "react";

export const metadata: Metadata = {
  title: {
    absolute: "InhubFlow | AI-Powered Social Selling Assistant",
  },
  description: "Inicia sesión en InhubFlow | AI-Powered Social Selling Assistant.",
};

export default function SignIn() {
  return (
    <Suspense fallback={null}>
      <SignInForm />
    </Suspense>
  );
}
