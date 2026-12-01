export default function CataloguePage() {
  return (
    <>
      <h1>Repository catalogue</h1>
      <section className="empty" aria-labelledby="catalogue-empty">
        <h2 id="catalogue-empty">No repositories yet</h2>
        <p>Imported repositories will appear here.</p>
      </section>
    </>
  );
}
