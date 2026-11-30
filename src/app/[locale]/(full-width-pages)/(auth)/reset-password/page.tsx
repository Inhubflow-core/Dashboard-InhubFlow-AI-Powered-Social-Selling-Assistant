import ResetPasswordForm from "@/components/auth/ResetPasswordForm";
import { Metadata } from "next";

export const metadata: Metadata = {
  title: {
    absolute: "InhubFlow | AI-Powered Social Selling Assistant",
  },
  description: "Activa o recupera tu acceso a InhubFlow | AI-Powered Social Selling Assistant.",
};

export default function ResetPasswordPage() {
  return <ResetPasswordForm />;
}
