# Interview Questions

1. Why is using floating point (like `0.1 + 0.2`) dangerous for financial applications, and how does using `BigInt` and minor units solve this?
2. In our `toMinorUnits` function, what would happen if we tried to represent "10.5" without padding the fractional part? Why is the padding step necessary?
3. Why did we choose to enforce the "sum to zero" rule and "append-only" ledger rule in the database (via triggers/constraints) rather than just in our Node.js application code?
