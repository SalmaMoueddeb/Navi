"""Unit tests for search result extraction + product filters."""

from extractors.search_results import extract_price, extract_products_from_page
from filters.product_filters import apply_filters, sort_by_price
from services.context_manager import sanitize_session_context, session_context_prompt_block


def test_extract_price_fr():
    assert extract_price("279,90 €") == 279.9
    assert extract_price("from 100 EUR") == 100.0


def test_extract_products_from_simple_html():
    html = """
    <html><body>
      <article class="product-card" data-product>
        <h2>Smartphone Samsung</h2>
        <span class="price">199,00 €</span>
        <a href="/p/1">voir</a>
        <img src="/img/1.jpg" />
      </article>
      <article class="product-card" data-product>
        <h3>Autre produit</h3>
        <div class="price">49.90</div>
      </article>
    </body></html>
    """
    products = extract_products_from_page(html, site_type="ecommerce", base_url="https://shop.test")
    assert len(products) >= 1
    assert products[0]["name"]
    assert products[0]["price"] in (199.0, 49.9) or products[0]["price"] is not None


def test_apply_filters_max_price_and_sort():
    products = [
        {"name": "A", "price": 100},
        {"name": "B", "price": 250},
        {"name": "C", "price": 80},
    ]
    out = apply_filters(products, {"max_price": 120, "sort": "price_asc"})
    assert [p["name"] for p in out] == ["C", "A"]


def test_sort_by_price():
    products = [{"name": "B", "price": 20}, {"name": "A", "price": 10}]
    assert sort_by_price(products)[0]["name"] == "A"


def test_session_context_prompt():
    ctx = sanitize_session_context(
        {
            "last_query": "smartphone",
            "results_count": 12,
            "summary": "12 produits trouvés pour smartphone",
        }
    )
    block = session_context_prompt_block(ctx)
    assert "smartphone" in block or "12" in block
    assert "nouvelle recherche" in block.lower() or "NE fais PAS" in block or "N'essaie PAS" in block
