describe("ci verify", () => {
  it("fails on purpose so CI must go red", () => {
    expect(1).toBe(2);
  });
});
