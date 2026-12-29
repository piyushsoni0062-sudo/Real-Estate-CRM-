import { useState } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { zodResolver } from "@hookform/resolvers/zod";
import { motion } from "framer-motion";
import { Eye, EyeOff } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { errorMessage } from "@/lib/api";
import { APP_NAME } from "@/lib/branding";
import { Button, FieldError, Input, Label } from "@/components/ui/primitives";

const schema = z.object({
  mobile: z.string().regex(/^[6-9]\d{9}$/, "Enter a valid 10-digit mobile number"),
  password: z.string().min(1, "Password is required"),
  rememberMe: z.boolean(),
});
type FormValues = z.infer<typeof schema>;

const DEMO_USERS = [
  { role: "Super Admin", mobile: "9000000001" },
  { role: "Sales Manager", mobile: "9000000003" },
  { role: "Sales Executive", mobile: "9000000004" },
  { role: "Telecaller", mobile: "9000000006" },
];

export default function LoginPage() {
  const { login, user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [serverError, setServerError] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  const {
    register,
    handleSubmit,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { mobile: "", password: "", rememberMe: true },
  });

  if (user) {
    return <Navigate to={(location.state as { from?: string } | null)?.from ?? "/"} replace />;
  }

  const onSubmit = async (values: FormValues) => {
    setServerError("");
    try {
      await login(values.mobile, values.password, values.rememberMe);
      navigate((location.state as { from?: string } | null)?.from ?? "/", { replace: true });
    } catch (err) {
      setServerError(errorMessage(err));
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-4">
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.3 }}
        className="w-full max-w-md"
      >
        <div className="mb-8 flex flex-col items-center text-center">
          <img src="/favicon.svg" alt="" className="mb-3 h-16 w-16 rounded-2xl shadow-card" />
          <h1 className="text-2xl font-bold tracking-tight">{APP_NAME}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Braj real estate CRM — leads, site visits, bookings and sales
          </p>
        </div>

        <div className="rounded-2xl border bg-card p-6 shadow-card sm:p-8">
          <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-4">
            <div>
              <Label htmlFor="mobile">Mobile Number</Label>
              <Input
                id="mobile"
                type="tel"
                inputMode="numeric"
                maxLength={10}
                placeholder="9000000001"
                autoComplete="username"
                {...register("mobile")}
              />
              <FieldError message={errors.mobile?.message} />
            </div>

            <div>
              <div className="flex items-center justify-between">
                <Label htmlFor="password">Password</Label>
                <Link
                  to="/forgot-password"
                  className="mb-1.5 text-xs font-medium text-primary hover:underline"
                >
                  Forgot password?
                </Link>
              </div>
              <div className="relative">
                <Input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  placeholder="••••••••"
                  autoComplete="current-password"
                  className="pr-10"
                  {...register("password")}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((s) => !s)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 cursor-pointer text-muted-foreground hover:text-foreground"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              <FieldError message={errors.password?.message} />
            </div>

            <label className="flex cursor-pointer items-center gap-2 text-sm text-muted-foreground">
              <input
                type="checkbox"
                className="h-4 w-4 cursor-pointer accent-[hsl(var(--primary))]"
                {...register("rememberMe")}
              />
              Keep me signed in for 30 days
            </label>

            {serverError && (
              <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive">
                {serverError}
              </p>
            )}

            <Button type="submit" className="w-full" size="lg" loading={isSubmitting}>
              Sign In
            </Button>
          </form>
        </div>

        <div className="mt-6 rounded-2xl border bg-card p-4 text-sm shadow-soft">
          <p className="font-semibold">Demo access</p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Tap a role to fill the login. Password for all: <span className="font-semibold">Password@123</span>
          </p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            {DEMO_USERS.map((d) => (
              <button
                key={d.mobile}
                type="button"
                onClick={() => {
                  setValue("mobile", d.mobile, { shouldValidate: true });
                  setValue("password", "Password@123", { shouldValidate: true });
                }}
                className="min-h-11 cursor-pointer rounded-xl border px-3 py-2 text-left transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="block text-xs font-semibold">{d.role}</span>
                <span className="block text-xs text-muted-foreground">{d.mobile}</span>
              </button>
            ))}
          </div>
        </div>
      </motion.div>
    </div>
  );
}
