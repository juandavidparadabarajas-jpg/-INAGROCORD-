import hashlib
import io
import json
import os
import re
import secrets
import threading
import time
from datetime import timedelta
from pathlib import Path
from urllib.parse import urlsplit

from bs4 import BeautifulSoup, NavigableString
from flask import Flask, abort, flash, redirect, render_template, request, send_from_directory, session, url_for
from PIL import Image, ImageOps
from werkzeug.security import check_password_hash, generate_password_hash
from waitress import serve

ROOT = Path(__file__).resolve().parents[1]
PRIVATE = Path(os.environ.get("LOCALAPPDATA", Path.home())) / "InagrocordPanel"
PRIVATE.mkdir(exist_ok=True)
CONFIG = PRIVATE / "cuenta.json"
if not CONFIG.exists():
    username = "editor-" + secrets.token_hex(3)
    password = secrets.token_urlsafe(18)
    config = {"user_hash": generate_password_hash(username), "hash": generate_password_hash(password), "secret": secrets.token_hex(32)}
    CONFIG.write_text(json.dumps(config))
    (PRIVATE / "acceso.txt").write_text(f"Usuario: {username}\nClave: {password}\n")
config = json.loads(CONFIG.read_text())
if "user_hash" not in config:
    username = (PRIVATE / "acceso.txt").read_text().splitlines()[0].split(":",1)[1].strip()
    config["user_hash"] = generate_password_hash(username)
    updated = CONFIG.with_suffix(".tmp")
    updated.write_text(json.dumps(config))
    updated.replace(CONFIG)
app = Flask(__name__, static_folder="static", static_url_path="/admin/recursos")
app.config.update(SECRET_KEY=config["secret"], MAX_CONTENT_LENGTH=24*1024*1024,
                  PERMANENT_SESSION_LIFETIME=timedelta(hours=4), SESSION_COOKIE_SAMESITE="Strict",
                  TRUSTED_HOSTS=["localhost","127.0.0.1","panel.inagrocord.com"])
pages = {"inicio": ROOT / "index.html", **{p.parent.name:p for p in ROOT.glob("*/index.html") if p.parent.name != "admin"}}
lock = threading.RLock()
attempts = []

@app.before_request
def protect():
    if request.method == "POST" and (not session.get("token") or not secrets.compare_digest(session["token"], request.form.get("token",""))):
        abort(403)
    if request.endpoint in {"edit","logout","create_product"} and not session.get("admin"):
        return redirect("/admin")

@app.after_request
def headers(response):
    if request.path.startswith("/admin"):
        response.headers.update({"Cache-Control":"no-store","X-Frame-Options":"DENY"})
    return response

@app.route("/admin", methods=["GET","POST"], strict_slashes=False)
def login():
    if session.get("admin"):
        return redirect("/admin/inicio")
    session.setdefault("token", secrets.token_hex(24))
    if request.method == "POST":
        with lock:
            attempts[:] = [t for t in attempts if t > time.time()-300]
            if len(attempts)>=12:
                abort(429,"Demasiados intentos. Espere cinco minutos.")
            valid_user = check_password_hash(config["user_hash"], request.form.get("user",""))
            valid_password = check_password_hash(config["hash"], request.form.get("password",""))
            if valid_user and valid_password:
                attempts.clear()
                session.clear()
                session.update(admin=True,token=secrets.token_hex(24))
                session.permanent=True
                return redirect("/admin/inicio")
            attempts.append(time.time())
        flash("Revise el usuario y la clave.")
    return render_template("panel.html")

@app.post("/admin/salir")
def logout():
    session.clear()
    return redirect("/admin")

def fields(soup):
    for node in soup.find_all(string=True):
        if type(node) is NavigableString and node.strip() and not node.find_parent(["script","style","svg","noscript"]) and node.parent:
            yield node,"texto","Texto",str(node)
    for tag in soup.select("img, a[href], iframe[src], input[placeholder], textarea[placeholder], meta[name=description], meta[property^='og:']"):
        if tag.name=="img":
            yield tag,"imagen",tag.get("alt") or "Imagen",tag["src"]
            yield tag,"alt","Descripción de imagen",tag.get("alt","")
        else:
            attr={"a":"href","iframe":"src","meta":"content"}.get(tag.name,"placeholder")
            yield tag,attr,tag.get_text(strip=True) or tag.get("title") or tag.get("property") or attr,tag.get(attr,"")

def upload(file):
    try:
        with Image.open(file.stream) as im:
            if im.width*im.height>24000000:
                raise ValueError("La imagen supera los 24 megapíxeles.")
            image=ImageOps.exif_transpose(im).convert("RGBA")
            image.thumbnail((2400,2400))
            data=io.BytesIO()
            image.save(data,"WEBP",quality=90)
    except (OSError, Image.DecompressionBombError) as exc:
        raise ValueError("Seleccione una fotografía o logo PNG, JPEG o WebP válido.") from exc
    raw=data.getvalue()
    name="foto-"+hashlib.sha256(raw).hexdigest()[:24]+".webp"
    (ROOT/"assets"/name).write_bytes(raw)
    return "assets/"+name

def editor_groups(items):
    groups = {"text": {}, "image": {}, "link": {}}
    regions = {"head":"Información de la página", "header":"Encabezado", "footer":"Pie de página",
               "dialog":"Ventana del producto", "main":"Contenido principal"}
    for index, (node, attr, label, value) in enumerate(items):
        tag = node.parent if isinstance(node, NavigableString) else node
        region = tag.find_parent(["head","header","footer","section","dialog","main"])
        title = "General"
        if region:
            heading = region.find(["h1","h2"])
            title = regions.get(region.name) or (heading.get_text(" ",strip=True) if heading else region.get("id","Página"))
        category = "text" if attr=="texto" else "image" if attr in {"alt","imagen"} else "link"
        field = {"index":index, "attr":attr, "label":label, "value":value}
        groups[category].setdefault(title, []).append(field)
    return groups

@app.route("/admin/productos/crear", methods=["GET", "POST"])
def create_product():
    categories = {"animal": "Origen animal", "mineral": "Minerales", "industrial": "Aplicaciones industriales"}
    values = request.form if request.method == "POST" else {}
    product_id = values.get("product_id", secrets.token_hex(16))
    if request.method == "POST":
        title = values.get("title", "").strip()
        description = values.get("description", "").strip()
        characteristics = values.get("characteristics", "").strip()
        category = values.get("category")
        photo = request.files.get("photo")
        try:
            if not re.fullmatch(r"[a-f0-9]{32}", product_id):
                raise ValueError("Abra de nuevo Crear producto e intente guardar.")
            if not title or len(title) > 120 or not description or len(description) > 2000 or len(characteristics) > 4000:
                raise ValueError("Complete el nombre y la descripción dentro de los límites indicados.")
            if category not in categories:
                raise ValueError("Seleccione una categoría.")
            if not photo or not photo.filename:
                raise ValueError("Seleccione una foto del producto.")
            with lock:
                path = pages["inicio"]
                raw = path.read_bytes()
                soup = BeautifulSoup(raw, "html.parser", from_encoding="utf-8")
                catalog = soup.select_one("#catalog-data")
                grid = soup.select_one(".product-grid")
                if catalog is None or grid is None:
                    raise ValueError("No se encontró el catálogo en la página de inicio.")
                products = json.loads(catalog.string)
                key = "producto-" + product_id
                if key not in products:
                    image = upload(photo)
                    product = {"titulo": title, "descripcion": description, "imagen": image,
                               "datos": [line.strip() for line in characteristics.splitlines() if line.strip()]}
                    products[key] = product
                    card = BeautifulSoup(render_template("product-card.html", product=product, key=key,
                                                         category=category, category_name=categories[category]), "html.parser")
                    purchase = grid.select_one(".purchase")
                    if purchase:
                        purchase.insert_before(card.article)
                    else:
                        grid.append(card.article)
                    catalog.string = json.dumps(products, ensure_ascii=False).replace("<", "\\u003c")
                    for svg in soup.select("[viewbox]"):
                        svg["viewBox"] = svg.attrs.pop("viewbox")
                    (PRIVATE / "inicio-anterior.html").write_bytes(raw)
                    temporary = path.with_suffix(".tmp")
                    temporary.write_bytes(soup.encode("utf-8"))
                    temporary.replace(path)
                flash("Producto creado. Ya aparece en el catálogo de la página de inicio.")
                return redirect("/admin/inicio")
        except ValueError as exc:
            flash(str(exc))
    return render_template("new-product.html", categories=categories, values=values, product_id=product_id)

@app.route("/admin/<key>",methods=["GET","POST"])
def edit(key):
    path=pages.get(key)
    if not path:
        abort(404)
    with lock:
        raw=path.read_bytes()
        version=hashlib.sha256(raw).hexdigest()
        soup=BeautifulSoup(raw,"html.parser",from_encoding="utf-8")
        items=list(fields(soup))
        catalog=soup.select_one("#catalog-data")
        products=json.loads(catalog.string) if catalog else {}
        if request.method=="POST":
            if request.form.get("version")!=version:
                abort(409,"Otra persona modificó esta página. Recárguela antes de guardar.")
            try:
                for i,(node,attr,label,old) in enumerate(items):
                    name=f"field{i}"
                    if attr=="imagen":
                        if file:=request.files.get(name):
                            node["src"]=("" if key=="inicio" else "../")+upload(file)
                        continue
                    value=request.form.get(name,old)
                    if value==old:
                        continue
                    if attr=="texto":
                        if node.parent.name=="option" and not node.parent.has_attr("value"):
                            node.parent["value"]=old
                        node.replace_with(value)
                    else:
                        if attr in {"href","src"}:
                            u=urlsplit(value)
                            if not value or any(ord(c)<32 for c in value) or u.scheme not in {"","https","mailto","tel"}:
                                raise ValueError("Revise el formato del enlace.")
                            if old.startswith("mailto:") and not value.startswith("mailto:"):
                                raise ValueError("El enlace de correo debe comenzar por mailto:.")
                            if attr=="src" and (u.scheme!="https" or u.hostname not in {"maps.google.com","www.google.com"}):
                                raise ValueError("Use una dirección HTTPS de Google Maps para el mapa.")
                        node[attr]=value
                for slug,product in products.items():
                    for prop in ["titulo","descripcion","datos"]:
                        value=request.form[f"{slug}-{prop}"]
                        product[prop]=value.splitlines() if prop=="datos" else value
                    if file:=request.files.get(slug+"-imagen"):
                        product["imagen"]=upload(file)
                if catalog:
                    catalog.string=json.dumps(products,ensure_ascii=False).replace("<","\\u003c")
                for svg in soup.select("[viewbox]"):
                    svg["viewBox"]=svg.attrs.pop("viewbox")
                (PRIVATE/(key+"-anterior.html")).write_bytes(raw)
                tmp=path.with_suffix(".tmp")
                tmp.write_bytes(soup.encode("utf-8"))
                tmp.replace(path)
                flash("Cambios guardados en la carpeta INAGROCORD. Puede revisarlos en «Ver página».")
                return redirect(url_for("edit",key=key))
            except ValueError as exc:
                flash(str(exc))
                return redirect(url_for("edit",key=key))
    return render_template("panel.html",key=key,pages=pages,groups=editor_groups(items),version=version,products=products)

def public_files():
    return [*pages.values(),*(ROOT/n for n in ("admin/index.html","styles.css","script.js","robots.txt","sitemap.xml")),*[p for p in (ROOT/"assets").rglob("*") if p.is_file()]]

@app.get("/")
@app.get("/<path:name>")
def site(name="index.html"):
    path=(ROOT/name).resolve()
    if path.is_dir():
        path=path/"index.html"
    if path not in public_files():
        abort(404)
    return send_from_directory(path.parent,path.name)

if __name__=="__main__":
    serve(app,host="127.0.0.1",port=8787)
