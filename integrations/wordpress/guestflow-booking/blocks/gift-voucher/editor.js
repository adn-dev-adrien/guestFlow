/**
 * Gift voucher block editor UI (build-free, plain ES — no JSX). Server-rendered: save() returns null.
 * The inspector lets the editor pick one photo per GuestFlow property for the « Pour se repérer » cards
 * (specs/gift-vouchers/gift-voucher-night-at-the-domain.md rule 6); GuestFlow stores none.
 */
(function () {
  if (!window.wp || !wp.blocks) return;
  var el = wp.element.createElement;
  var __ = wp.i18n.__;
  var useState = wp.element.useState;
  var useEffect = wp.element.useEffect;
  var useBlockProps = wp.blockEditor.useBlockProps;
  var InspectorControls = wp.blockEditor.InspectorControls;
  var MediaUpload = wp.blockEditor.MediaUpload;
  var MediaUploadCheck = wp.blockEditor.MediaUploadCheck;
  var PanelBody = wp.components.PanelBody;
  var Button = wp.components.Button;

  // The GuestFlow properties through the plugin's REST proxy: [{ id, name }], empty when GuestFlow is out of reach.
  function useProperties() {
    var state = useState(null);
    useEffect(function () {
      var alive = true;
      wp.apiFetch({ path: '/guestflow/v1/properties' }).then(function (res) {
        if (alive) state[1](res && Array.isArray(res.data) ? res.data : []);
      }).catch(function () {
        if (alive) state[1]([]);
      });
      return function () { alive = false; };
    }, []);
    return state[0];
  }

  function photoRow(property, image, onPick, onRemove) {
    return el('div', { key: property.id, style: { marginBottom: '16px' } },
      el('strong', { style: { display: 'block', marginBottom: '6px' } }, property.name || ('#' + property.id)),
      image && image.url ? el('img', { src: image.url, alt: image.alt || '', style: { width: '100%', maxWidth: '148px', aspectRatio: '4 / 3', objectFit: 'cover', borderRadius: '7px', display: 'block', marginBottom: '6px' } }) : null,
      el(MediaUploadCheck, {},
        el(MediaUpload, {
          allowedTypes: ['image'],
          value: image && image.id,
          onSelect: onPick,
          render: function (media) {
            return el(Button, { variant: 'secondary', onClick: media.open },
              image && image.url ? __('Changer la photo', 'guestflow-booking') : __('Choisir une photo', 'guestflow-booking'));
          },
        })),
      image && image.url ? el(Button, { variant: 'link', isDestructive: true, style: { marginLeft: '12px' }, onClick: onRemove }, __('Retirer', 'guestflow-booking')) : null
    );
  }

  wp.blocks.registerBlockType('guestflow/gift-voucher', {
    edit: function (props) {
      var images = props.attributes.ideaImages || {};
      var properties = useProperties();

      function setImage(propertyId, image) {
        var next = Object.assign({}, images);
        if (image) next[propertyId] = image; else delete next[propertyId];
        props.setAttributes({ ideaImages: next });
      }

      var panel = properties === null
        ? el('p', {}, __('Chargement…', 'guestflow-booking'))
        : (properties.length
          ? properties.map(function (p) {
            return photoRow(p, images[p.id],
              function (media) { setImage(p.id, { id: media.id, url: media.url, alt: media.alt || '' }); },
              function () { setImage(p.id, null); });
          })
          : el('p', {}, __('Aucun logement GuestFlow à afficher.', 'guestflow-booking')));

      return el('div', useBlockProps(),
        el(InspectorControls, {},
          el(PanelBody, { title: __('Photos des logements', 'guestflow-booking'), initialOpen: true },
            el('p', { style: { color: '#6b7280' } }, __('Une photo par logement, affichée sous « Pour se repérer » sur le bon « Séjour ».', 'guestflow-booking')),
            panel)),
        el('div', { className: 'gf-block gf-editor-preview', style: { padding: '1rem', border: '1px dashed #c3c4c7', borderRadius: '8px' } },
          el('strong', {}, __('Bon cadeau GuestFlow', 'guestflow-booking')),
          el('p', { style: { margin: '.5rem 0 0', color: '#6b7280' } },
            __('Le formulaire d’achat s’affiche ici sur le site.', 'guestflow-booking'))
        )
      );
    },
    save: function () { return null; },
  });
})();
