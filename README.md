# React + Vite

This template provides a minimal setup to get React working in Vite with HMR and some ESLint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is enabled on this template. See [this documentation](https://react.dev/learn/react-compiler) for more information.

Note: This will impact Vite dev & build performances.
You can also try [the experimental native React Compiler support in plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react/README.md#rust-react-compiler) by using `compiler: true` in the plugin options instead of using the Babel plugin.

## Expanding the ESLint configuration

If you are developing a production application, we recommend using TypeScript with type-aware lint rules enabled. Check out the [TS template](https://github.com/vitejs/vite/tree/main/packages/create-vite/template-react-ts) for information on how to integrate TypeScript and [`typescript-eslint`](https://typescript-eslint.io) in your project.

## Backend API documentation

- [Phase 3 — Trip Management and Passenger Bus Search](docs/phase-3-trip-search.md)
- [Phase 4 — Seat Layout and Seat Availability](docs/phase-4-seat-management.md)
- [Phase 5 — Booking and Seat Locking](docs/phase-5-bookings.md)
- [Phase 6 — Passenger Authentication and Profile Management](docs/phase-6-passenger-auth.md)
- [Phase 6.1 — Authentication and Booking Hardening](docs/phase-6.1-auth-hardening.md)
- [Phase 7 — Razorpay Payments and Booking Confirmation](docs/phase-7-payments.md)
