import java.io.File;
import java.nio.file.Path;
import java.nio.file.Paths;
import javax.xml.XMLConstants;
import javax.xml.parsers.DocumentBuilderFactory;
import javax.xml.transform.stream.StreamSource;
import javax.xml.validation.SchemaFactory;
import no.difi.vefa.validator.Validator;
import no.difi.vefa.validator.ValidatorBuilder;
import no.difi.vefa.validator.api.IValidation;
import no.difi.vefa.validator.source.DirectorySource;
import no.difi.xsd.vefa.validator._1.AssertionType;
import no.difi.xsd.vefa.validator._1.FlagType;
import no.difi.xsd.vefa.validator._1.SectionType;

/**
 * Validates e-invoice documents the way the Peppol network does: the OASIS
 * UBL 2.1 schema, then the official Peppol BIS Billing 3.0 rules (CEN EN 16931
 * and Peppol, national rules included) run by DFØ's VEFA validator.
 *
 * Usage: java Validate <vefa package dir> <UBL xsd dir> <file>...
 * Exits 1 when any file has an error or a fatal; warnings are printed only.
 */
public class Validate {
  private static int failures = 0;

  private static void report(IValidation validation, String file) {
    for (SectionType section : validation.getReport().getSection()) {
      for (AssertionType a : section.getAssertion()) {
        // The package carries the rules, not the schema; the schema is checked above.
        if ("SYSTEM-007".equals(a.getIdentifier())) continue;
        System.out.println("  " + a.getFlag() + " " + a.getIdentifier() + " " + a.getText());
        if (a.getFlag() == FlagType.ERROR || a.getFlag() == FlagType.FATAL) failures++;
      }
    }
    if (validation.getChildren() != null) {
      for (IValidation child : validation.getChildren()) report(child, file);
    }
  }

  public static void main(String[] args) throws Exception {
    Path xsdDir = Paths.get(args[1]);
    SchemaFactory schemas = SchemaFactory.newInstance(XMLConstants.W3C_XML_SCHEMA_NS_URI);
    var invoiceSchema =
        schemas.newSchema(xsdDir.resolve("maindoc/UBL-Invoice-2.1.xsd").toFile());
    var creditNoteSchema =
        schemas.newSchema(xsdDir.resolve("maindoc/UBL-CreditNote-2.1.xsd").toFile());
    DocumentBuilderFactory parser = DocumentBuilderFactory.newInstance();
    parser.setNamespaceAware(true);

    try (Validator validator =
        ValidatorBuilder.newValidator().setSource(new DirectorySource(Paths.get(args[0]))).build()) {
      for (int i = 2; i < args.length; i++) {
        File file = new File(args[i]);
        int before = failures;
        String root = parser.newDocumentBuilder().parse(file).getDocumentElement().getLocalName();
        System.out.println(file.getName() + " (" + root + ")");
        try {
          (root.equals("CreditNote") ? creditNoteSchema : invoiceSchema)
              .newValidator()
              .validate(new StreamSource(file));
        } catch (org.xml.sax.SAXException e) {
          System.out.println("  FATAL XSD " + e.getMessage());
          failures++;
        }
        IValidation validation = validator.validate(file.toPath());
        report(validation, file.getName());
        System.out.println(failures == before ? "  OK" : "  FAILED");
      }
    }
    System.out.println(failures == 0 ? "All documents valid." : failures + " error(s).");
    System.exit(failures == 0 ? 0 : 1);
  }
}
